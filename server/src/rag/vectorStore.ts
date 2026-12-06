import { q, T, vec } from "../db/pg";
import { chunkId } from "../utils";
import type { Chunk } from "./chunker";

export interface ChunkRow {
  id: string;
  doc_id: string;
  ord: number;
  content: string;
  score: number;
  title: string;
}

export async function insertChunks(
  docId: string,
  chunks: Chunk[],
  vectors: number[][]
): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const id = chunkId(docId, chunks[i].ord);
    ids.push(id);
    await q(
      `INSERT INTO ${T("chunks")} (id, doc_id, ord, content, char_count, embedding)
       VALUES ($1,$2,$3,$4,$5,$6::vector)
       ON CONFLICT (id) DO UPDATE
          SET content = EXCLUDED.content, embedding = EXCLUDED.embedding, char_count = EXCLUDED.char_count`,
      [id, docId, chunks[i].ord, chunks[i].content, chunks[i].charCount, vec(vectors[i])]
    );
  }
  return ids;
}

export async function searchChunks(
  embedding: number[],
  topK: number,
  docIds?: string[]
): Promise<ChunkRow[]> {
  const args: unknown[] = [vec(embedding), topK];
  let where = "";
  if (docIds?.length) {
    where = "WHERE c.doc_id = ANY($3::text[])";
    args.push(docIds);
  }
  return q<ChunkRow>(
    `SELECT c.id, c.doc_id, c.ord, c.content,
            1 - (c.embedding <=> $1::vector) AS score,
            d.title
       FROM ${T("chunks")} c
       JOIN ${T("documents")} d ON d.id = c.doc_id
       ${where}
      ORDER BY c.embedding <=> $1::vector
      LIMIT $2`,
    args
  );
}

export interface EntityRow {
  id: string;
  name: string;
  canonical: string;
  type: string;
  description: string;
  score: number;
}

export async function searchEntities(embedding: number[], topK = 8): Promise<EntityRow[]> {
  return q<EntityRow>(
    `SELECT id, name, canonical, type, description,
            1 - (embedding <=> $1::vector) AS score
       FROM ${T("entities")}
      WHERE embedding IS NOT NULL
      ORDER BY embedding <=> $1::vector
      LIMIT $2`,
    [vec(embedding), topK]
  );
}

export async function findEntitiesByName(names: string[]): Promise<EntityRow[]> {
  if (!names.length) return [];
  return q<EntityRow>(
    `SELECT id, name, canonical, type, description, 1.0::real AS score
       FROM ${T("entities")}
      WHERE canonical = ANY($1::text[]) OR lower(name) = ANY($1::text[])
      LIMIT 50`,
    [names.map((n) => n.toLowerCase())]
  );
}

export async function countTable(suffix: "documents" | "chunks" | "entities" | "relations") {
  const row = await q<{ n: string }>(`SELECT count(*)::text AS n FROM ${T(suffix)}`);
  return Number(row[0]?.n ?? 0);
}