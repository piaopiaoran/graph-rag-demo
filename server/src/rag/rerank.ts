import { config } from "../config";
import { rerank } from "../llm/client";
import { createLogger } from "../logger";
import type { Evidence } from "../types";

const log = createLogger("rerank");

/** 中文无空格，用 2-gram 覆盖率做降级启发式打分 */
function ngramOverlap(query: string, text: string): number {
  const q = query.replace(/\s+/g, "").toLowerCase();
  if (q.length < 2) return 0;
  const grams = new Set<string>();
  for (let i = 0; i < q.length - 1; i++) grams.add(q.slice(i, i + 2));
  let hit = 0;
  for (const g of grams) if (text.toLowerCase().includes(g)) hit++;
  return grams.size ? hit / grams.size : 0;
}

export interface RerankOutcome {
  items: Evidence[];
  applied: boolean;
  fallback: boolean;
  note: string;
}

/**
 * 主路：cross-encoder（bge-reranker-v2-m3）
 * 降级：0.65 * ngram 覆盖率 + 0.35 * 归一化 RRF 分 —— 保证本地断网也能跑完整链路
 */
export async function rerankEvidence(
  query: string,
  candidates: Evidence[],
  topN: number
): Promise<RerankOutcome> {
  if (!candidates.length) return { items: [], applied: false, fallback: false, note: "无候选" };

  try {
    const docs = candidates.map((c) => c.text.slice(0, config.rerank.maxChars));
    const hits = await rerank(query, docs, Math.min(topN, docs.length));
    if (!hits.length) throw new Error("empty rerank result");

    const minScore = Math.min(...hits.map((h) => h.score));
    const maxScore = Math.max(...hits.map((h) => h.score));
    const span = maxScore - minScore || 1;

    const items: Evidence[] = [];
    for (const h of hits) {
      const base = candidates[h.index];
      if (!base) continue;
      const norm = Number(((h.score - minScore) / span).toFixed(4));
      if (h.score < config.rerank.apiThreshold && norm < 0.3) continue;
      items.push({
        ...base,
        score: norm,
        meta: { ...(base.meta ?? {}), ceScore: h.score },
      });
    }

    return {
      items: (items.length ? items : candidates).slice(0, topN),
      applied: true,
      fallback: false,
      note: `cross-encoder 精排 ${hits.length} 条`,
    };
  } catch (e) {
    log.warn("rerank api failed, fallback to heuristic", (e as Error).message);
    const maxRrf = Math.max(...candidates.map((c) => c.score), 0.0001);
    const scored = candidates
      .map((c) => ({
        ...c,
        score: Number(
          (0.65 * ngramOverlap(query, c.text) + 0.35 * (c.score / maxRrf)).toFixed(4)
        ),
        meta: { ...c.meta, rerankMode: "heuristic" },
      }))
      .sort((a, b) => b.score - a.score);
    return {
      items: scored.slice(0, topN),
      applied: false,
      fallback: true,
      note: `降级启发式（${(e as Error).message.slice(0, 60)}）`,
    };
  }
}