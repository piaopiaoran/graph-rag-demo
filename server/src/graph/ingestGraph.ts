import { END, START, StateGraph } from "@langchain/langgraph";
import { config } from "../config";
import { q, T } from "../db/pg";
import { embed } from "../llm/client";
import { createLogger } from "../logger";
import { alignEntities } from "../rag/aligner";
import { chunkText } from "../rag/chunker";
import { extractTriples } from "../rag/extractor";
import { writeChunks, writeDocumentNode, writeEntities, writeRelations } from "../rag/graphStore";
import { insertChunks } from "../rag/vectorStore";
import type { AlignedEntity, ExtractionResult, Triple } from "../types";
import { newId, normalizeName } from "../utils";
import { IngestState, type IngestStateType } from "./state";

const log = createLogger("ingest");

const step = (node: string, label: string, t0: number, summary: string, detail?: Record<string, unknown>) => ({
  trace: [{ node, label, status: "ok" as const, ms: Date.now() - t0, summary, detail }],
});

async function prepare(state: IngestStateType) {
  const t0 = Date.now();
  const docId = newId("d_");
  const text = state.text.trim();
  await q(
    `INSERT INTO graph_rag_demo_documents (id, title, source, content, char_count, status)
     VALUES ($1,$2,$3,$4,$5,'running')`,
    [docId, state.title || `未命名文档 ${docId.slice(-6)}`, state.source ?? "manual", text, text.length]
  );
  return {
    docId,
    text,
    ...step("prepare", "清洗入库", t0, `${text.length} 字，已建文档记录`, { docId }),
  };
}

function chunkNode(state: IngestStateType) {
  const t0 = Date.now();
  const chunks = chunkText(state.text, state.chunkSize || config.retrieval.chunkSize, state.chunkOverlap);
  if (!chunks.length) throw new Error("文本为空或过短，无法切块");
  const avg = Math.round(chunks.reduce((s, c) => s + c.charCount, 0) / chunks.length);
  return {
    chunks,
    ...step("chunk", "递归切块", t0, `${chunks.length} 块，平均 ${avg} 字`, {
      preview: chunks.slice(0, 3).map((c) => c.content.slice(0, 80)),
    }),
  };
}

async function embedChunks(state: IngestStateType) {
  const t0 = Date.now();
  const vectors = await embed(state.chunks.map((c) => c.content));
  return {
    vectors,
    ...step("embedChunks", "分块向量化", t0, `${vectors.length} 条 × ${vectors[0]?.length ?? 0} 维`, {
      model: config.embedding.model,
    }),
  };
}

async function persistChunks(state: IngestStateType) {
  const t0 = Date.now();
  await insertChunks(state.docId, state.chunks, state.vectors);
  await writeDocumentNode({
    id: state.docId,
    title: state.title,
    source: state.source,
    charCount: state.text.length,
  });
  await writeChunks(state.docId, state.chunks);
  return step("persistChunks", "双写分块", t0, "pgvector + Neo4j Chunk 节点已写入");
}

async function extract(state: IngestStateType) {
  const t0 = Date.now();
  const extraction = await extractTriples(state.chunks, state.docId);
  return {
    extraction,
    ...step(
      "extract",
      "三元组抽取",
      t0,
      `${extraction.entities.length} 实体 / ${extraction.relations.length} 关系（schema 已约束）`,
      { sample: extraction.relations.slice(0, 5) }
    ),
  };
}

async function align(state: IngestStateType) {
  const t0 = Date.now();
  const extraction = state.extraction as unknown as ExtractionResult;
  const { aligned, aliasCount } = await alignEntities(extraction.entities, state.docId);
  const merged = aligned.filter((a) => a.merged).length;
  return {
    aligned,
    aliasCount,
    ...step("align", "实体对齐", t0, `${aligned.length} 实体，合并 ${merged} 个，新增别名 ${aliasCount}`, {
      threshold: config.retrieval.alignThreshold,
      merged: aligned.filter((a) => a.merged).map((a) => `${a.name}→${a.id}`).slice(0, 5),
    }),
  };
}

async function writeGraph(state: IngestStateType) {
  const t0 = Date.now();
  const extraction = state.extraction as unknown as ExtractionResult;
  const aligned = state.aligned as unknown as AlignedEntity[];

  const chunkIdsByCanonical = new Map<string, string[]>();
  for (const e of extraction.entities) {
    chunkIdsByCanonical.set(normalizeName(e.name), e.chunkIds ?? []);
  }
  await writeEntities(aligned, state.docId, chunkIdsByCanonical);
  await writeRelations(extraction.relations, aligned, state.docId);

  // 关系同时落 PG，作为事实表供统计 / 排查；出处取并集，证据 / 次数合并保留
  const byCanonical = new Map(aligned.map((a) => [a.canonical, a]));
  for (const r of extraction.relations) {
    const s = aligned.find((a) => a.name === r.source) ?? byCanonical.get(r.source.toLowerCase());
    const t = aligned.find((a) => a.name === r.target) ?? byCanonical.get(r.target.toLowerCase());
    if (!s || !t) continue;
    const id = `r_${state.docId.slice(-6)}_${s.id.slice(-6)}_${t.id.slice(-6)}_${r.relation}`;
    const docIds = r.docIds ?? [state.docId];
    const chunkIds = r.chunkIds ?? [];
    await q(
      `INSERT INTO ${T("relations")}
         (id, src_id, dst_id, rel_type, description, weight,
          source_doc_ids, source_chunk_ids, evidence_text, start_char, end_char,
          mentions, extractor, extracted_at, doc_id, chunk_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7::text[],$8::text[],$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (id) DO UPDATE
          SET description = CASE
                WHEN length(EXCLUDED.description) > length(coalesce(${T("relations")}.description,''))
                THEN EXCLUDED.description ELSE ${T("relations")}.description END,
              weight = GREATEST(${T("relations")}.weight, EXCLUDED.weight),
              source_doc_ids = (SELECT array_agg(DISTINCT x)
                                  FROM unnest(${T("relations")}.source_doc_ids || EXCLUDED.source_doc_ids) AS x),
              source_chunk_ids = (SELECT array_agg(DISTINCT x)
                                    FROM unnest(${T("relations")}.source_chunk_ids || EXCLUDED.source_chunk_ids) AS x),
              evidence_text = CASE
                WHEN length(coalesce(EXCLUDED.evidence_text,'')) > length(coalesce(${T("relations")}.evidence_text,''))
                THEN EXCLUDED.evidence_text ELSE ${T("relations")}.evidence_text END,
              mentions = ${T("relations")}.mentions + EXCLUDED.mentions,
              doc_id = coalesce(${T("relations")}.doc_id, EXCLUDED.doc_id),
              chunk_id = coalesce(${T("relations")}.chunk_id, EXCLUDED.chunk_id)`,
      [
        id, s.id, t.id, r.relation, r.description ?? "", r.confidence ?? 0.7,
        docIds, chunkIds, r.evidenceText ?? null, r.startChar ?? null, r.endChar ?? null,
        r.mentions ?? 1, r.extractor ?? null, r.extractedAt ?? null,
        docIds[0] ?? null, chunkIds[0] ?? null,
      ]
    );
  }

  return {
    entityCount: aligned.length,
    relationCount: extraction.relations.length,
    ...step("writeGraph", "写入图库", t0, `${aligned.length} 节点 / ${extraction.relations.length} 边`, {
      cypher: "MERGE (e:Entity {canonical}) ... MERGE (s)-[:REL]->(t)",
    }),
  };
}

async function finalize(state: IngestStateType) {
  const t0 = Date.now();
  await q(
    `UPDATE graph_rag_demo_documents
        SET status='done', chunk_count=$2, entity_count=$3, relation_count=$4, updated_at=now()
      WHERE id=$1`,
    [state.docId, state.chunks.length, state.entityCount, state.relationCount]
  );
  log.info(`ingest done doc=${state.docId} chunks=${state.chunks.length} ents=${state.entityCount}`);
  return step("finalize", "收尾", t0, "文档状态置为 done");
}

const builder: any = new StateGraph(IngestState)
  .addNode("prepare", prepare)
  .addNode("chunk", chunkNode)
  .addNode("embedChunks", embedChunks)
  .addNode("persistChunks", persistChunks)
  .addNode("extract", extract)
  .addNode("align", align)
  .addNode("writeGraph", writeGraph)
  .addNode("finalize", finalize)
  .addEdge(START, "prepare")
  .addEdge("prepare", "chunk")
  .addEdge("chunk", "embedChunks")
  .addEdge("embedChunks", "persistChunks")
  .addEdge("persistChunks", "extract")
  .addEdge("extract", "align")
  .addEdge("align", "writeGraph")
  .addEdge("writeGraph", "finalize")
  .addEdge("finalize", END);

export const ingestGraph = builder.compile();