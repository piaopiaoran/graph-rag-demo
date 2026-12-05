import fs from "node:fs";
import path from "node:path";
import { Pool, type QueryResultRow } from "pg";
import { config } from "../config";
import { log } from "../logger";

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

/** 表名统一走这里，前缀只在 config 里定义一次 */
export const T = (suffix: string) => `${config.tablePrefix}_${suffix}`;

export async function ensureSchema(): Promise<void> {
  const file = path.join(__dirname, "schema.sql");
  const sql = fs.readFileSync(file, "utf8");
  await pool.query(sql);
  log.info(`pgvector schema ready (prefix=${config.tablePrefix})`);
}

export async function q<R extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = []
): Promise<R[]> {
  const res = await pool.query<R>(sql, params as never[]);
  return res.rows;
}

export async function q1<R extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = []
): Promise<R | null> {
  const rows = await q<R>(sql, params);
  return rows[0] ?? null;
}

/** pgvector 入参：'[0.1,0.2,...]' */
export const vec = (v: number[]) => `[${v.map((x) => x.toFixed(6)).join(",")}]`;

export interface RunPayload {
  question?: string;
  answer?: string;
  latencyMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  trace?: unknown[];
  result?: Record<string, unknown>;
  status?: string;
}

/** 一次问答/建图的完整链路落库，供回放与对照实验 */
export async function saveRun(runId: string, kind: "query" | "ingest", p: RunPayload): Promise<void> {
  await q(
    `INSERT INTO ${T("runs")}
        (id, kind, status, question, answer, latency_ms,
         prompt_tokens, completion_tokens, trace, result)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [
      runId,
      kind,
      p.status ?? "done",
      p.question ?? null,
      p.answer ?? null,
      p.latencyMs ?? 0,
      p.promptTokens ?? 0,
      p.completionTokens ?? 0,
      JSON.stringify(p.trace ?? []),
      JSON.stringify(p.result ?? {}),
    ]
  );
}

export async function logRetrieval(
  runId: string,
  channel: "vector" | "graph" | "fused" | "rerank",
  items: Array<{ id: string; score: number; payload?: Record<string, unknown> }>
): Promise<void> {
  if (!items.length) return;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    await q(
      `INSERT INTO ${T("retrieval_logs")} (id, run_id, channel, ref_id, rank, score, payload)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [`${runId}-${channel}-${i + 1}`, runId, channel, it.id, i + 1, it.score, JSON.stringify(it.payload ?? {})]
    );
  }
}

export async function pingPg(): Promise<boolean> {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}