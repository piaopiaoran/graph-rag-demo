import { writeBatches } from "../db/neo4j";
import type { AlignedEntity, Triple } from "../types";
import { chunkId, normalizeName, sha1 } from "../utils";
import type { Chunk } from "./chunker";

/**
 * Neo4j 只做「读模型」，PG 是事实表。
 * 这里全部 MERGE，重复跑同一份文档不会产生重复节点。
 */

export async function writeDocumentNode(doc: {
  id: string;
  title: string;
  source?: string;
  charCount: number;
}): Promise<void> {
  await writeBatches(
    `UNWIND $rows AS r
     MERGE (d:Document {id: r.id})
       SET d.title = r.title, d.source = r.source, d.charCount = r.charCount, d.updatedAt = datetime()`,
    [{ id: doc.id, title: doc.title, source: doc.source ?? "", charCount: doc.charCount }]
  );
}

export async function writeChunks(docId: string, chunks: Chunk[]): Promise<string[]> {
  const rows = chunks.map((c) => ({
    id: chunkId(docId, c.ord),
    docId,
    ord: c.ord,
    text: c.content,
  }));
  await writeBatches(
    `UNWIND $rows AS r
     MERGE (c:Chunk {id: r.id})
       SET c.docId = r.docId, c.ord = r.ord, c.text = r.text
     WITH c, r
     MERGE (d:Document {id: r.docId})
     MERGE (d)-[:HAS_CHUNK]->(c)`,
    rows
  );
  return rows.map((r) => r.id);
}

export async function writeEntities(
  aligned: AlignedEntity[],
  docId: string,
  chunkIdsByCanonical: Map<string, string[]> = new Map()
): Promise<void> {
  const rows = aligned.map((a) => ({
    canonical: a.canonical,
    id: a.id,
    name: a.name,
    type: a.type,
    description: a.description,
    docId,
    chunkIds: chunkIdsByCanonical.get(a.canonical) ?? [],
  }));
  await writeBatches(
    `UNWIND $rows AS r
     MERGE (e:Entity {canonical: r.canonical})
       ON CREATE SET e.id = r.id, e.name = r.name, e.type = r.type,
                     e.description = r.description, e.mentions = 1,
                     e.sourceChunkIds = r.chunkIds
       ON MATCH  SET e.mentions = coalesce(e.mentions, 1) + 1,
                     e.description = CASE WHEN size(coalesce(r.description,'')) > size(coalesce(e.description,''))
                                          THEN r.description ELSE e.description END,
                     e.sourceChunkIds = CASE WHEN size(r.chunkIds) > 0 THEN r.chunkIds ELSE e.sourceChunkIds END
     WITH e, r
     MATCH (c:Chunk) WHERE c.docId = r.docId AND c.text CONTAINS r.name
     MERGE (e)-[:MENTIONED_IN]->(c)`,
    rows
  );
}

export async function writeRelations(
  relations: Triple[],
  aligned: AlignedEntity[],
  docId: string
): Promise<void> {
  const byName = new Map(aligned.map((a) => [a.name, a]));
  const byCanonical = new Map(aligned.map((a) => [a.canonical, a]));
  const resolve = (n: string) =>
    byName.get(n) ?? byCanonical.get(normalizeName(n)) ?? undefined;

  const payload = [];
  for (const r of relations) {
    const s = resolve(r.source);
    const t = resolve(r.target);
    if (!s || !t || s.canonical === t.canonical) continue;
    payload.push({
      id: `r_${sha1(`${s.canonical}|${r.relation}|${t.canonical}`).slice(0, 20)}`,
      srcCanonical: s.canonical,
      dstCanonical: t.canonical,
      relType: r.relation,
      description: r.description ?? "",
      weight: r.confidence ?? 0.7,
      docId,
      sourceDocIds: r.docIds ?? [docId],
      sourceChunkIds: r.chunkIds ?? [],
      evidenceText: r.evidenceText ?? "",
      mentions: r.mentions ?? 1,
      extractor: r.extractor ?? null,
    });
  }

  await writeBatches(
    `UNWIND $rows AS r
     MATCH (s:Entity {canonical: r.srcCanonical})
     MATCH (t:Entity {canonical: r.dstCanonical})
     MERGE (s)-[x:REL {id: r.id}]->(t)
       SET x.type = r.relType, x.description = r.description,
           x.weight = r.weight, x.docId = r.docId,
           x.sourceDocIds = r.sourceDocIds, x.sourceChunkIds = r.sourceChunkIds,
           x.evidenceText = r.evidenceText, x.mentions = r.mentions,
           x.extractor = r.extractor`,
    payload
  );
}

export async function deleteDocumentGraph(docId: string): Promise<void> {
  await writeBatches(
    `MATCH (d:Document {id: r.id}) OPTIONAL MATCH (d)-[:HAS_CHUNK]->(c:Chunk)
     DETACH DELETE d, c`,
    [{ id: docId }]
  );
  // 清掉失去出处的孤立实体
  await writeBatches(
    `MATCH (e:Entity) WHERE NOT (e)-[:MENTIONED_IN]->(:Chunk) DETACH DELETE e`,
    [{ _: 1 }]
  );
}