import { cy, int } from "../db/neo4j";
import { embed, embedOne } from "../llm/client";
import { createLogger } from "../logger";
import type { Evidence, GraphEdge, GraphNode, LinkedEntity } from "../types";
import { clamp, normalizeName } from "../utils";
import { findEntitiesByName, searchEntities } from "./vectorStore";

const log = createLogger("retrieve");

const NODE_LIMIT = 120;

interface PathRow {
  nodes: Array<{ id: string; name: string; type: string; description: string }>;
  rels: Array<{ id: string; type: string; src: string; dst: string; description: string }>;
}

/** 实体链接：关键词精确命中 + 问题向量近邻，两路合并去重 */
export async function linkEntities(
  question: string,
  keywords: string[],
  topK = 8
): Promise<LinkedEntity[]> {
  const out = new Map<string, LinkedEntity>();

  const canonicals = keywords.map((k) => normalizeName(k)).filter(Boolean);
  if (canonicals.length) {
    const exact = await findEntitiesByName(canonicals);
    for (const e of exact) {
      out.set(e.id, { id: e.id, name: e.name, type: e.type, score: 1, via: "exact" });
    }
  }

  try {
    const qv = await embedOne(question);
    const near = await searchEntities(qv, topK);
    for (const e of near) {
      const score = Number(e.score);
      if (score < 0.5) continue;
      const prev = out.get(e.id);
      if (!prev) {
        out.set(e.id, {
          id: e.id,
          name: e.name,
          type: e.type,
          score,
          via: prev ? "exact" : "vector",
        });
      } else if (score > prev.score) {
        prev.score = score;
      }
    }
  } catch (e) {
    log.warn("entity vector linking failed", (e as Error).message);
  }

  return [...out.values()].sort((a, b) => b.score - a.score).slice(0, topK);
}

export interface SubgraphResult {
  nodes: GraphNode[];
  edges: GraphEdge[];
  facts: Evidence[];
  chunks: Evidence[];
}

/**
 * 从命中实体出发做 k 跳扩展。hops 用整数校验后拼进 Cypher
 * （Neo4j 的可变长边界不支持参数化，必须字面量）。
 */
export async function expandSubgraph(
  entityIds: string[],
  hops: number
): Promise<SubgraphResult> {
  if (!entityIds.length) return { nodes: [], edges: [], facts: [], chunks: [] };
  const h = clamp(hops, 1, 3);

  const paths = await cy<PathRow>(
    `MATCH (s:Entity) WHERE s.id IN $ids
     MATCH p = (s)-[:REL*1..${h}]-(t:Entity)
     WITH p LIMIT ${NODE_LIMIT}
     RETURN [n IN nodes(p) | {id: n.id, name: n.name, type: n.type, description: coalesce(n.description,'')}] AS nodes,
            [x IN relationships(p) | {id: x.id, type: x.type, src: startNode(x).id,
                                      dst: endNode(x).id, description: coalesce(x.description,'')}] AS rels`,
    { ids: entityIds }
  );

  const nodeMap = new Map<string, GraphNode>();
  const edgeMap = new Map<string, GraphEdge>();
  const factSet = new Map<string, Evidence>();
  const hitSet = new Set(entityIds);

  for (const p of paths) {
    for (const n of p.nodes ?? []) {
      if (!n?.id) continue;
      const prev = nodeMap.get(n.id);
      if (prev) prev.degree = (prev.degree ?? 0) + 1;
      else
        nodeMap.set(n.id, {
          id: n.id,
          name: n.name,
          type: n.type,
          description: n.description,
          degree: 1,
          hit: hitSet.has(n.id),
        });
    }
    for (const r of p.rels ?? []) {
      if (!r?.id || edgeMap.has(r.id)) continue;
      edgeMap.set(r.id, {
        id: r.id,
        source: r.src,
        target: r.dst,
        type: r.type,
        description: r.description,
        weight: 1,
      });
      const s = p.nodes.find((n) => n.id === r.src);
      const t = p.nodes.find((n) => n.id === r.dst);
      if (s && t) {
        const text = `${s.name} —${r.type}→ ${t.name}${r.description ? `：${r.description}` : ""}`;
        factSet.set(r.id, {
          id: `p_${r.id}`,
          channel: "path",
          text,
          score: 0,
          meta: { src: s.name, rel: r.type, dst: t.name },
        });
      }
    }
  }

  // 命中实体的原文出处，作为证据引用
  const chunkRows = await cy<{ id: string; text: string; ord: number; docId: string; title: string }>(
    `MATCH (e:Entity)-[:MENTIONED_IN]->(c:Chunk)
      WHERE e.id IN $ids
      OPTIONAL MATCH (d:Document)-[:HAS_CHUNK]->(c)
      RETURN DISTINCT c.id AS id, c.text AS text, c.ord AS ord,
             c.docId AS docId, coalesce(d.title,'') AS title
      LIMIT 12`,
    { ids: entityIds }
  );

  const facts = [...factSet.values()];
  facts.forEach((f, i) => {
    f.score = 1 / (1 + i * 0.1);
  });

  const chunks = chunkRows.map((c, i) => ({
    id: c.id,
    channel: "graph" as const,
    text: c.text,
    score: 1 / (1 + i * 0.15),
    ord: c.ord,
    docId: c.docId,
    title: c.title,
  }));

  return { nodes: [...nodeMap.values()], edges: [...edgeMap.values()], facts, chunks };
}

/** Neo4j 的 count()/int 参数会返回 Integer 对象，前端要的是 number */
const toNum = (v: unknown): number =>
  typeof v === "number" ? v : Number((v as { low?: number })?.low ?? 0);

/** 全图概览（图谱页首屏） */
export async function graphOverview(limit = 80): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }> {
  const nodes = await cy<{ id: string; name: string; type: string; description: string; degree: unknown }>(
    `MATCH (e:Entity)
     OPTIONAL MATCH (e)-[r:REL]-()
     WITH e, count(r) AS degree
     RETURN e.id AS id, e.name AS name, e.type AS type,
            coalesce(e.description,'') AS description, degree
     ORDER BY degree DESC
     LIMIT $limit`,
    { limit: int(limit) }
  );
  const ids = new Set(nodes.map((n) => n.id));
  const edges = await cy<GraphEdge>(
    `MATCH (s:Entity)-[r:REL]->(t:Entity)
     RETURN r.id AS id, s.id AS source, t.id AS target, r.type AS type,
            coalesce(r.description,'') AS description, coalesce(r.weight,1) AS weight
     LIMIT 400`
  );
  return {
    nodes: nodes.map((n) => {
      const degree = toNum(n.degree);
      return { ...n, degree, mentions: degree };
    }),
    edges: edges
      .filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => ({ ...e, weight: toNum(e.weight) || 1 })),
  };
}

export async function graphStats() {
  const rows = await cy<{ entities: unknown; rels: unknown; chunks: unknown }>(
    `CALL { MATCH (e:Entity) RETURN count(e) AS entities }
     CALL { MATCH (:Entity)-[r:REL]->(:Entity) RETURN count(r) AS rels }
     CALL { MATCH (c:Chunk) RETURN count(c) AS chunks }
     RETURN entities, rels, chunks`
  );
  const r = rows[0];
  return {
    entities: toNum(r?.entities),
    relations: toNum(r?.rels),
    chunks: toNum(r?.chunks),
  };
}

export { embed };