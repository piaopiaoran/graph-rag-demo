import { Router } from "express";
import { z } from "zod";
import { config } from "../config";
import { q, q1 } from "../db/pg";
import { pingNeo4j } from "../db/neo4j";
import { pingPg } from "../db/pg";
import { pingRedis } from "../db/redis";
import { ingestGraph } from "../graph/ingestGraph";
import { buildPayload, queryGraph } from "../graph/queryGraph";
import { createLogger } from "../logger";
import { graphOverview, graphStats } from "../rag/retriever";
import { countTable } from "../rag/vectorStore";
import { newId } from "../utils";
import { rateLimit } from "./rateLimit";
import { SAMPLE_DOCS } from "./samples";

const log = createLogger("api");
export const router = Router();

const QueryBody = z.object({
  question: z.string().min(2).max(500),
  topK: z.number().int().min(1).max(30).optional(),
  hops: z.number().int().min(1).max(3).optional(),
  useRerank: z.boolean().optional(),
});

const IngestBody = z.object({
  title: z.string().max(120).optional(),
  text: z.string().min(20, "正文至少 20 字").max(200_000),
  source: z.string().max(200).optional(),
});

/* ------------------------------- 健康检查 ------------------------------- */
router.get("/health", async (_req, res) => {
  const [pgOk, neoOk, redisOk] = await Promise.all([pingPg(), pingNeo4j(), pingRedis()]);
  const counts = pgOk
    ? {
        documents: await countTable("documents").catch(() => 0),
        chunks: await countTable("chunks").catch(() => 0),
        entities: await countTable("entities").catch(() => 0),
        relations: await countTable("relations").catch(() => 0),
      }
    : null;
  res.json({
    ok: pgOk && neoOk,
    services: { postgres: pgOk, neo4j: neoOk, redis: redisOk },
    counts,
    config: {
      tablePrefix: config.tablePrefix,
      llmModel: config.llm.model,
      embeddingModel: config.embedding.model,
      rerankModel: config.rerank.model,
      langsmith: config.langsmith.tracing,
      rateLimitPerMin: config.rateLimitPerMin,
    },
  });
});

/* ------------------------------- 建图 ------------------------------- */
router.post("/documents", rateLimit("ingest", Math.max(5, Math.floor(config.rateLimitPerMin / 6))), async (req, res, next) => {
  try {
    const body = IngestBody.parse(req.body);
    const t0 = Date.now();
    const docId = newId("d_");
    const state = await ingestGraph.invoke(
      {
        docId,
        title: body.title ?? body.text.slice(0, 18),
        source: body.source ?? "manual",
        text: body.text,
        chunkSize: config.retrieval.chunkSize,
        chunkOverlap: config.retrieval.chunkOverlap,
      },
      { configurable: { thread_id: docId } }
    );

    res.json({
      docId: state.docId,
      title: state.title,
      chunks: state.chunks.length,
      entities: state.entityCount,
      relations: state.relationCount,
      aliases: state.aliasCount,
      trace: state.trace,
      sampleEntities: state.aligned.slice(0, 12),
      sampleRelations: (state.extraction as { relations?: unknown[] } | null)?.relations?.slice(0, 12) ?? [],
      latencyMs: Date.now() - t0,
    });
  } catch (e) {
    next(e);
  }
});

router.get("/documents", async (_req, res, next) => {
  try {
    const rows = await q(
      `SELECT id, title, source, char_count, chunk_count, entity_count, relation_count,
              status, created_at
         FROM ${config.tablePrefix}_documents
        ORDER BY created_at DESC
        LIMIT 50`
    );
    res.json({ items: rows });
  } catch (e) {
    next(e);
  }
});

/* 原文回看：文档正文 + 分块，证据卡片点「原文」时用 */
router.get("/documents/:id", async (req, res, next) => {
  try {
    const doc = await q1<{
      id: string;
      title: string;
      source: string | null;
      content: string;
      char_count: number;
      chunk_count: number;
      entity_count: number;
      relation_count: number;
      status: string;
      created_at: string;
    }>(
      `SELECT id, title, source, content, char_count, chunk_count,
              entity_count, relation_count, status, created_at
         FROM ${config.tablePrefix}_documents
        WHERE id = $1`,
      [req.params.id]
    );
    if (!doc) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const chunks = await q<{ id: string; ord: number; content: string; char_count: number }>(
      `SELECT id, ord, content, char_count
         FROM ${config.tablePrefix}_chunks
        WHERE doc_id = $1
        ORDER BY ord`,
      [req.params.id]
    );
    res.json({ ...doc, chunks });
  } catch (e) {
    next(e);
  }
});

router.delete("/documents/:id", async (req, res, next) => {
  try {
    const row = await q1<{ id: string }>(
      `DELETE FROM ${config.tablePrefix}_documents WHERE id = $1 RETURNING id`,
      [req.params.id]
    );
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({ deleted: row.id, note: "Neo4j 侧请调用 /api/graph/cleanup 或重跑 reconcile" });
  } catch (e) {
    next(e);
  }
});

/* ------------------------------- 问答 ------------------------------- */
router.post("/query", rateLimit("query"), async (req, res, next) => {
  try {
    const body = QueryBody.parse(req.body);
    const t0 = Date.now();
    const runId = newId("run_");
    const state = await queryGraph.invoke({
      runId,
      question: body.question,
      topK: body.topK ?? config.retrieval.topK,
      hops: body.hops ?? config.retrieval.hops,
      useRerank: body.useRerank ?? true,
    });
    res.json(buildPayload(state, runId, Date.now() - t0));
  } catch (e) {
    next(e);
  }
});

/**
 * SSE 流式：每完成一个节点推一条 node 事件，前端据此点亮链路。
 * 用 streamMode="values" 而不是 "updates"，这样能直接拿到最终 state。
 */
router.post("/query/stream", rateLimit("query"), async (req, res) => {
  const body = QueryBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "invalid_body", detail: body.error.flatten() });
    return;
  }
  const t0 = Date.now();
  const runId = newId("run_");

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  let closed = false;
  req.on("close", () => {
    closed = true;
  });

  try {
    const stream = await queryGraph.stream(
      {
        runId,
        question: body.data.question,
        topK: body.data.topK ?? config.retrieval.topK,
        hops: body.data.hops ?? config.retrieval.hops,
        useRerank: body.data.useRerank ?? true,
      },
      { streamMode: "values" }
    );

    let emitted = 0;
    let last: any = null;
    for await (const state of stream) {
      last = state;
      const trace = (state.trace ?? []) as Array<{ node: string }>;
      for (let i = emitted; i < trace.length; i++) {
        send("node", trace[i]);
      }
      emitted = trace.length;
      if (closed) break;
    }

    if (last) {
      send("done", buildPayload(last, runId, Date.now() - t0));
    }
    send("end", { runId });
  } catch (e) {
    log.error("stream query failed", (e as Error).message);
    send("error", { message: (e as Error).message, runId });
  } finally {
    res.end();
  }
});

/* ------------------------------- 图谱 ------------------------------- */
router.get("/graph/overview", async (req, res, next) => {
  try {
    const limit = Math.min(Number(req.query.limit ?? 80), 200);
    res.json(await graphOverview(limit));
  } catch (e) {
    next(e);
  }
});

router.get("/graph/stats", async (_req, res, next) => {
  try {
    const [neo, pg] = await Promise.all([
      graphStats(),
      Promise.all([
        countTable("documents"),
        countTable("chunks"),
        countTable("entities"),
        countTable("relations"),
      ]),
    ]);
    res.json({
      neo4j: neo,
      postgres: { documents: pg[0], chunks: pg[1], entities: pg[2], relations: pg[3] },
    });
  } catch (e) {
    next(e);
  }
});

router.get("/graph/search", async (req, res, next) => {
  try {
    const keyword = String(req.query.q ?? "").trim();
    if (!keyword) {
      res.json({ items: [] });
      return;
    }
    const rows = await q(
      `SELECT id, name, canonical, type, description, mentions
         FROM ${config.tablePrefix}_entities
        WHERE name ILIKE $1 OR canonical ILIKE $1
        ORDER BY mentions DESC
        LIMIT 20`,
      [`%${keyword}%`]
    );
    res.json({ items: rows });
  } catch (e) {
    next(e);
  }
});

/* ------------------------------- 历史链路 ------------------------------- */
router.get("/runs", async (req, res, next) => {
  try {
    const limit = Math.min(Number(req.query.limit ?? 20), 100);
    const rows = await q(
      `SELECT id, kind, status, question, answer, latency_ms, prompt_tokens, completion_tokens,
              trace, created_at
         FROM ${config.tablePrefix}_runs
        ORDER BY created_at DESC
        LIMIT $1`,
      [limit]
    );
    res.json({ items: rows });
  } catch (e) {
    next(e);
  }
});

router.get("/runs/:id/logs", async (req, res, next) => {
  try {
    const rows = await q(
      `SELECT channel, ref_id, rank, score, payload
         FROM ${config.tablePrefix}_retrieval_logs
        WHERE run_id = $1
        ORDER BY channel, rank`,
      [req.params.id]
    );
    res.json({ items: rows });
  } catch (e) {
    next(e);
  }
});

/* ------------------------------- 样例数据 ------------------------------- */
router.post("/seed", rateLimit("seed", 10), async (req, res, next) => {
  try {
    const force = Boolean((req.body ?? {}).force);
    const results = [];
    for (const doc of SAMPLE_DOCS) {
      // 同一篇样例已经建过就不再重复灌，避免连点「导入样例」堆出一串重复文档
      if (!force) {
        const exists = await q1<{ id: string }>(
          `SELECT id FROM ${config.tablePrefix}_documents
            WHERE title = $1 AND status = 'done' LIMIT 1`,
          [doc.title]
        );
        if (exists) {
          results.push({ title: doc.title, skipped: true });
          continue;
        }
      }
      const docId = newId("d_");
      const state = await ingestGraph.invoke({
        docId,
        title: doc.title,
        source: "sample",
        text: doc.text,
        chunkSize: config.retrieval.chunkSize,
        chunkOverlap: config.retrieval.chunkOverlap,
      });
      results.push({
        title: doc.title,
        chunks: state.chunks.length,
        entities: state.entityCount,
        relations: state.relationCount,
      });
    }
    res.json({ ok: true, docs: results });
  } catch (e) {
    next(e);
  }
});