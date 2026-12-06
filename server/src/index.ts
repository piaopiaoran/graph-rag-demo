import "./bootstrap";
import fs from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { ZodError } from "zod";
import { config } from "./config";
import { ensureSchema, q } from "./db/pg";
import { initNeo4j } from "./db/neo4j";
import { initRedis } from "./db/redis";
import { router } from "./api/router";
import { docPages } from "./api/docPages";
import { createLogger } from "./logger";

const log = createLogger("server");
const app = express();

app.use(express.json({ limit: "4mb" }));

// 手写 CORS：少一个依赖，行为也更可控
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin && (config.corsOrigins.includes(origin) || config.corsOrigins.includes("*"))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Request-Id");
  res.setHeader("Access-Control-Expose-Headers", "X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset");
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
});

app.use(config.apiPrefix, router);

// 原文库：后端直出的目录页 / 正文页（独立 HTML，不走 React SPA）
app.use("/docs", docPages);

// 生产：直接托管构建好的前端（frontend 也可以在 dev 模式单独跑）
const webDist = path.resolve(__dirname, "../../web/dist");
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(webDist, "index.html")));
  log.info(`serving frontend from ${webDist}`);
} else {
  app.get("/", (_req, res) =>
    res.json({
      message: "graph_rag_demo API is running",
      hint: "前端请 cd web && npm run dev，或先 npm run build 再启动",
      docs: `${config.apiPrefix}/health`,
    })
  );
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    res.status(400).json({ error: "invalid_body", issues: err.issues });
    return;
  }
  const message = err instanceof Error ? err.message : String(err);
  log.error("request failed", message);
  const status = /ECONNREFUSED|not initialised/i.test(message) ? 503 : 500;
  res.status(status).json({ error: "server_error", message });
});

async function bootstrap() {
  log.info(`starting ${config.appName}`);
  try {
    await ensureSchema();
  } catch (e) {
    throw new Error(
      `Postgres 连接失败（${config.databaseUrl}）：${(e as Error).message}\n` +
        "  → 确认实例在跑、库里有 pgvector 扩展（CREATE EXTENSION vector;）"
    );
  }
  // 上次进程被强杀/关机时，running 的文档不会再有结果，启动时标成 failed，避免一直转圈
  await q(
    `UPDATE ${config.tablePrefix}_documents
        SET status = 'failed', error = coalesce(error, '进程中断'), updated_at = now()
      WHERE status IN ('running','pending')`
  ).catch(() => undefined);

  try {
    await initNeo4j();
  } catch (e) {
    throw new Error(
      `Neo4j 连接失败（${config.neo4j.uri}，user=${config.neo4j.user}）：${(e as Error).message}\n` +
        "  → 本地没起的话执行 make neo4j（密码与 .env 的 NEO4J_PASSWORD 保持一致）"
    );
  }
  await initRedis();

  const server = app.listen(config.port, () => {
    log.info(`API ready http://127.0.0.1:${config.port}${config.apiPrefix}/health`);
    log.info(`LLM ${config.llm.model} @ ${config.llm.baseUrl}`);
    log.info(`embedding ${config.embedding.model} ${config.embedding.dims}d`);
    log.info(`LangSmith tracing=${config.langsmith.tracing ? "on" : "off"}`);
  });

  const shutdown = async (signal: string) => {
    log.info(`${signal} received, shutting down`);
    server.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

bootstrap().catch((e) => {
  log.error("bootstrap failed", (e as Error).message);
  process.exit(1);
});