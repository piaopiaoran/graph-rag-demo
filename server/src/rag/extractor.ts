import { config } from "../config";
import { chat } from "../llm/client";
import { createLogger } from "../logger";
import { ENTITY_TYPES, EXTRACTION_SYSTEM, RELATION_TYPES, extractionUser } from "../prompts";
import type { EntityType, ExtractionResult, ExtractedEntity, Triple } from "../types";
import { chunkId, dedup, normalizeName, parseJsonSalvage, shorten, unionArrays } from "../utils";

/** 抽取器标识：随三元组落库，便于审计「这条事实是哪个模型 / 链路版本抽出来的」 */
const EXTRACTOR = `llm:${config.llm.model}`;

const log = createLogger("extract");

interface RawExtraction {
  entities?: Array<{ name?: string; type?: string; description?: string }>;
  relations?: Array<{
    source?: string;
    target?: string;
    relation?: string;
    type?: string;
    description?: string;
    confidence?: number;
  }>;
}

const ENTITY_SET = new Set<string>(ENTITY_TYPES);
const REL_SET = new Set<string>(RELATION_TYPES);

function coerceType(t?: string): EntityType {
  const hit = [...ENTITY_SET].find((x) => x.toLowerCase() === (t ?? "").toLowerCase());
  return (hit as EntityType) ?? "Other";
}

function coerceRelation(r?: string): string {
  const up = (r ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (REL_SET.has(up)) return up;
  const alias: Record<string, string> = {
    IS_A: "DEFINED_AS",
    IS: "RELATES_TO",
    RELATED_TO: "RELATES_TO",
    HAS: "BELONGS_TO",
    CONTAINS: "PART_OF",
    NEEDS: "DEPENDS_ON",
    BASED_ON: "DEPENDS_ON",
    USE: "USES",
    IMPLEMENT: "USES",
    CAUSE: "CAUSES",
    SOLVE: "SOLVES",
    IMPROVE: "SOLVES",
    IN: "LOCATED_IN",
    AT: "LOCATED_IN",
    COMPARE: "COMPARES_WITH",
  };
  return alias[up] ?? "RELATES_TO";
}

/** schema 约束在这里落地：类型不在白名单的直接丢，避免图谱被脏类型污染 */
export function sanitize(raw: RawExtraction): ExtractionResult {
  const entities: ExtractedEntity[] = [];
  for (const e of raw.entities ?? []) {
    const name = (e?.name ?? "").trim();
    if (!name || name.length > 40) continue;
    entities.push({
      name,
      type: coerceType(e?.type),
      description: shorten(e?.description ?? "", 60),
    });
  }

  const names = new Set(entities.map((e) => normalizeName(e.name)));
  const relations: Triple[] = [];
  for (const r of raw.relations ?? []) {
    const s = (r?.source ?? "").trim();
    const t = (r?.target ?? "").trim();
    const rel = coerceRelation(r?.relation ?? r?.type);
    if (!s || !t || normalizeName(s) === normalizeName(t)) continue;
    // 两端必须存在于实体表，否则关系悬空
    if (!names.has(normalizeName(s)) || !names.has(normalizeName(t))) continue;
    relations.push({
      source: s,
      target: t,
      relation: rel,
      description: shorten(r?.description ?? "", 60),
      confidence: Math.max(0, Math.min(1, Number(r?.confidence ?? 0.7))),
    });
  }

  return {
    entities: dedup(entities, (e) => normalizeName(e.name)),
    relations: dedup(relations, (r) => `${normalizeName(r.source)}|${r.relation}|${normalizeName(r.target)}`),
  };
}

/** 抽取窗口比 embedding 分块更小：输出更短、JSON 不易被截断，实体召回也更稳 */
const EXTRACT_WINDOW = 260;
const WINDOW_OVERLAP = 40;
const MAX_WINDOWS_PER_CHUNK = 4;

interface Window {
  text: string;
  startChar: number;
  endChar: number;
}

function splitWindows(text: string): Window[] {
  if (text.length <= EXTRACT_WINDOW) return [{ text, startChar: 0, endChar: text.length }];
  const out: Window[] = [];
  const step = EXTRACT_WINDOW - WINDOW_OVERLAP;
  for (let i = 0; i < text.length && out.length < MAX_WINDOWS_PER_CHUNK; i += step) {
    const slice = text.slice(i, i + EXTRACT_WINDOW);
    out.push({ text: slice, startChar: i, endChar: Math.min(i + slice.length, text.length) });
  }
  return out;
}

async function extractOne(text: string): Promise<ExtractionResult> {
  const res = await chat(
    [
      { role: "system", content: EXTRACTION_SYSTEM },
      { role: "user", content: extractionUser(text) },
    ],
    { json: true, temperature: 0, maxTokens: 4096 }
  );
  const { data, salvaged } = parseJsonSalvage<RawExtraction>(res.text);
  if (salvaged) log.warn("completion truncated, salvaged partial JSON");
  return sanitize(data);
}

async function pMap<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

export interface ExtractionChunk {
  ord: number;
  content: string;
}

/**
 * 逐窗口抽取后做全局合并（跨块同一实体只留一份，描述取最长的）。
 * 出处在抽取当下就绑定到三元组 / 实体上；合并去重时来源取并集、出现次数累加，不重抹来源。
 */
export async function extractTriples(
  chunks: ExtractionChunk[],
  docId: string
): Promise<ExtractionResult> {
  const windows: Array<{ chunkId: string; docId: string; win: Window }> = [];
  chunks.forEach((c) => {
    const cid = chunkId(docId, c.ord);
    splitWindows(c.content).forEach((win) => windows.push({ chunkId: cid, docId, win }));
  });

  const results = await pMap(windows, config.agent.maxParallel, async (w, i) => {
    const empty = { entities: [], relations: [] } as ExtractionResult;
    try {
      const first = await extractOne(w.win.text);
      if (first.entities.length > 0) return first;
      // 空结果可能是模型抖动，重试一次；仍空就认了
      if (w.win.text.length > 60) return await extractOne(w.win.text);
      return first;
    } catch (e) {
      log.warn(`window#${i} (chunk=${w.chunkId}) extraction failed`, (e as Error).message);
      return empty;
    }
  });

  const extractedAt = new Date().toISOString();

  // —— 实体合并：描述取最长，出处分块 / 文档取并集 ——
  const entityMap = new Map<string, ExtractedEntity>();
  results.forEach((r, wi) => {
    const { chunkId: cid, docId: did } = windows[wi];
    for (const e of r.entities) {
      const key = normalizeName(e.name);
      const prev = entityMap.get(key);
      if (!prev) {
        entityMap.set(key, { ...e, chunkIds: [cid], docIds: [did] });
      } else {
        const desc = (e.description?.length ?? 0) > (prev.description?.length ?? 0) ? e.description : prev.description;
        entityMap.set(key, {
          ...prev,
          description: desc,
          chunkIds: unionArrays(prev.chunkIds, [cid]),
          docIds: unionArrays(prev.docIds, [did]),
        });
      }
    }
  });

  // —— 关系合并：出处并集、证据取最长、出现次数累加、置信度取最高 ——
  const relMap = new Map<string, Triple>();
  results.forEach((r, wi) => {
    const { chunkId: cid, docId: did, win } = windows[wi];
    for (const rel of r.relations) {
      const key = `${normalizeName(rel.source)}|${rel.relation}|${normalizeName(rel.target)}`;
      const prev = relMap.get(key);
      if (!prev) {
        relMap.set(key, {
          ...rel,
          docIds: [did],
          chunkIds: [cid],
          evidenceText: win.text,
          startChar: win.startChar,
          endChar: win.endChar,
          mentions: 1,
          extractor: EXTRACTOR,
          extractedAt,
        });
      } else {
        const prevLen = prev.evidenceText?.length ?? 0;
        relMap.set(key, {
          ...prev,
          docIds: unionArrays(prev.docIds, [did]),
          chunkIds: unionArrays(prev.chunkIds, [cid]),
          evidenceText: win.text.length > prevLen ? win.text : prev.evidenceText,
          startChar: prev.startChar ?? win.startChar,
          endChar: prev.endChar ?? win.endChar,
          mentions: (prev.mentions ?? 1) + 1,
          confidence: Math.max(prev.confidence ?? 0, rel.confidence ?? 0),
        });
      }
    }
  });

  return { entities: [...entityMap.values()], relations: [...relMap.values()] };
}