import { config } from "../config";
import { q, q1, T, vec } from "../db/pg";
import { embed } from "../llm/client";
import { createLogger } from "../logger";
import type { AlignedEntity, EntityType, ExtractedEntity } from "../types";
import { normalizeName, sha1 } from "../utils";

const log = createLogger("align");

interface ExistingEntityRow {
  id: string;
  name: string;
  canonical: string;
  type: string;
  description: string;
  score?: number;
}

/**
 * 实体对齐（Graph RAG 最难也最容易被问的一环）。三级策略：
 *  1) canonical 完全相同 → 复用已有节点（不新建）
 *  2) 向量相似度 ≥ alignThreshold 且 type 一致 → 合并，并写一条 alias 审计
 *  3) 都不满足 → 新建；id 由 canonical 派生，保证跨批次幂等
 */
export async function alignEntities(
  entities: ExtractedEntity[],
  docId: string
): Promise<{ aligned: AlignedEntity[]; aliasCount: number }> {
  if (!entities.length) return { aligned: [], aliasCount: 0 };

  const texts = entities.map((e) => (e.description ? `${e.name}：${e.description}` : e.name));
  const vectors = await embed(texts);

  const rows: Array<{ a: AlignedEntity; emb: number[]; fresh: boolean; chunkIds: string[] }> = [];
  let aliasCount = 0;

  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    const canonical = normalizeName(e.name);
    const emb = vectors[i];
    const chunkIds = e.chunkIds ?? [];

    const exact = await q1<ExistingEntityRow>(
      `SELECT id, name, canonical, type, description FROM ${T("entities")} WHERE canonical = $1`,
      [canonical]
    );
    if (exact) {
      rows.push({
        a: {
          id: exact.id,
          name: exact.name,
          canonical,
          type: exact.type as EntityType,
          description: e.description || exact.description,
          merged: true,
          sim: 1,
        },
        emb,
        fresh: false,
        chunkIds,
      });
      continue;
    }

    const cands = await q<ExistingEntityRow>(
      `SELECT id, name, canonical, type, description,
              1 - (embedding <=> $1::vector) AS score
         FROM ${T("entities")}
        WHERE embedding IS NOT NULL AND type = $2
        ORDER BY embedding <=> $1::vector
        LIMIT 3`,
      [vec(emb), e.type]
    );
    const best = cands[0];
    if (best && Number(best.score) >= config.retrieval.alignThreshold) {
      rows.push({
        a: {
          id: best.id,
          name: best.name,
          canonical: best.canonical,
          type: best.type as EntityType,
          description: e.description || best.description,
          merged: true,
          sim: Number(best.score),
        },
        emb,
        fresh: false,
        chunkIds,
      });
      await q(
        `INSERT INTO ${T("entity_aliases")} (alias, entity_id, sim)
         VALUES ($1,$2,$3)
         ON CONFLICT (alias) DO UPDATE SET entity_id = EXCLUDED.entity_id, sim = EXCLUDED.sim`,
        [canonical, best.id, Number(best.score)]
      );
      aliasCount++;
      log.info(`alias merge "${e.name}" -> "${best.name}" sim=${Number(best.score).toFixed(3)}`);
      continue;
    }

    rows.push({
      a: {
        id: `e_${sha1(canonical).slice(0, 20)}`,
        name: e.name,
        canonical,
        type: e.type,
        description: e.description ?? "",
        merged: false,
        sim: best ? Number(best.score) : 0,
      },
      emb,
      fresh: true,
      chunkIds,
    });
  }

  // 落 PG 事实表（幂等 upsert；出处分块 / 文档冲突时取并集）
  for (const { a, chunkIds } of rows) {
    await q(
      `INSERT INTO ${T("entities")}
          (id, name, canonical, type, description, mentions, doc_ids, chunk_ids)
       VALUES ($1,$2,$3,$4,$5,1,$6::text[],$7::text[])
       ON CONFLICT (canonical) DO UPDATE
          SET mentions = ${T("entities")}.mentions + 1,
              description = CASE
                 WHEN length(EXCLUDED.description) > length(${T("entities")}.description)
                 THEN EXCLUDED.description ELSE ${T("entities")}.description END,
              doc_ids = (SELECT array_agg(DISTINCT x)
                           FROM unnest(${T("entities")}.doc_ids || EXCLUDED.doc_ids) AS x),
              chunk_ids = (SELECT array_agg(DISTINCT x)
                             FROM unnest(${T("entities")}.chunk_ids || EXCLUDED.chunk_ids) AS x),
              updated_at = now()`,
      [a.id, a.name, a.canonical, a.type, a.description, [docId], chunkIds]
    );
  }

  // 新建节点补向量（合并节点沿用已有向量，避免覆盖成同义描述）
  for (const { a, emb, fresh } of rows) {
    if (!fresh) continue;
    await q(`UPDATE ${T("entities")} SET embedding = $2::vector WHERE id = $1`, [a.id, vec(emb)]);
  }

  return { aligned: rows.map((r) => r.a), aliasCount };
}