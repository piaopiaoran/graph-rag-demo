import path from "node:path";
import dotenv from "dotenv";

// 依次尝试项目根 / server 目录下的 .env
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config();

const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);
const bool = (v: string | undefined, d = false) =>
  v === undefined ? d : ["1", "true", "yes", "on"].includes(v.toLowerCase());

export const config = {
  appName: process.env.APP_NAME ?? "graph_rag_demo",
  apiPrefix: process.env.API_PREFIX ?? "/api",
  port: num(process.env.PORT, 8000),
  corsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  /** 所有业务表统一前缀，代码里不要写死表名 */
  tablePrefix: process.env.TABLE_PREFIX ?? "graph_rag_demo",

  databaseUrl: process.env.DATABASE_URL ?? "postgresql://postgres@127.0.0.1:5432/postgres",
  redisUrl: process.env.REDIS_URL ?? "redis://127.0.0.1:6379",
  rateLimitPerMin: num(process.env.RATE_LIMIT_PER_MIN, 60),

  neo4j: {
    uri: process.env.NEO4J_URI ?? "bolt://127.0.0.1:7687",
    user: process.env.NEO4J_USER ?? "neo4j",
    password: process.env.NEO4J_PASSWORD ?? "graphrag123",
    database: process.env.NEO4J_DATABASE ?? "neo4j",
  },

  llm: {
    provider: process.env.LLM_PROVIDER ?? "openai",
    baseUrl: process.env.LLM_BASE_URL ?? "https://api.deepseek.com/v1",
    apiKey: process.env.LLM_API_KEY ?? "",
    model: process.env.LLM_MODEL ?? "deepseek-chat",
    temperature: num(process.env.LLM_TEMPERATURE, 0.2),
    maxTokens: num(process.env.LLM_MAX_TOKENS, 3072),
    timeoutMs: num(process.env.LLM_TIMEOUT_MS, 30000),
    maxRetries: num(process.env.LLM_MAX_RETRIES, 2),
  },

  distill: {
    model: process.env.DISTILL_MODEL || undefined,
    baseUrl: process.env.DISTILL_BASE_URL || undefined,
    apiKey: process.env.DISTILL_API_KEY || undefined,
    jsonMode: process.env.DISTILL_JSON_MODE ?? "object",
    temperature: num(process.env.DISTILL_TEMPERATURE, 0),
  },

  embedding: {
    provider: process.env.EMBEDDING_PROVIDER ?? "siliconflow",
    baseUrl: process.env.EMBEDDING_BASE_URL ?? "https://api.siliconflow.cn/v1",
    apiKey: process.env.EMBEDDING_API_KEY ?? "",
    model: process.env.EMBEDDING_MODEL ?? "BAAI/bge-m3",
    dims: num(process.env.EMBEDDING_DIMS, 1024),
    batchSize: num(process.env.EMBEDDING_BATCH_SIZE, 32),
  },

  rerank: {
    provider: process.env.RERANK_PROVIDER ?? "siliconflow",
    baseUrl: process.env.RERANK_BASE_URL ?? "https://api.siliconflow.cn/v1",
    apiKey: process.env.RERANK_API_KEY ?? "",
    model: process.env.RERANK_MODEL ?? "BAAI/bge-reranker-v2-m3",
    timeoutMs: num(process.env.RERANK_TIMEOUT_MS, 8000),
    maxChars: num(process.env.RERANK_MAX_CHARS, 1600),
    apiThreshold: num(process.env.RERANK_API_THRESHOLD, 0.05),
    shadow: bool(process.env.RERANK_SHADOW, false),
  },

  judge: {
    apiKey: process.env.JUDGE_API_KEY ?? "",
    baseUrl: process.env.JUDGE_BASE_URL ?? "https://api.typesafe.ai",
    model: process.env.JUDGE_MODEL ?? "jev-latest",
    timeoutMs: num(process.env.JUDGE_TIMEOUT_MS, 30000),
  },

  agent: {
    maxParallel: num(process.env.AGENT_MAX_PARALLEL, 3),
    globalTokenBudget: num(process.env.AGENT_GLOBAL_TOKEN_BUDGET, 12000),
    maxSteps: num(process.env.AGENT_MAX_STEPS_PER_AGENT, 3),
    delegationTtlMs: num(process.env.DELEGATION_TOKEN_TTL_MS, 60000),
  },

  langsmith: {
    tracing: bool(process.env.LANGSMITH_TRACING, false),
    apiKey: process.env.LANGSMITH_API_KEY ?? "",
    project: process.env.LANGSMITH_PROJECT ?? "graph_rag_demo",
    endpoint: process.env.LANGSMITH_ENDPOINT ?? "https://api.smith.langchain.com",
  },

  retrieval: {
    chunkSize: num(process.env.CHUNK_SIZE, 480),
    chunkOverlap: num(process.env.CHUNK_OVERLAP, 80),
    topK: num(process.env.RETRIEVE_TOP_K, 8),
    hops: num(process.env.GRAPH_HOPS, 2),
    alignThreshold: num(process.env.ALIGN_THRESHOLD, 0.92),
    rrfK: 60,
  },
} as const;

/** langchain-core 只认环境变量，这里把配置回写，打开 LangSmith tracing */
export function applyLangsmithEnv() {
  if (!config.langsmith.tracing || !config.langsmith.apiKey) {
    process.env.LANGSMITH_TRACING = "false";
    process.env.LANGCHAIN_TRACING_V2 = "false";
    return;
  }
  process.env.LANGSMITH_TRACING = "true";
  process.env.LANGCHAIN_TRACING_V2 = "true";
  process.env.LANGSMITH_API_KEY = config.langsmith.apiKey;
  process.env.LANGCHAIN_API_KEY = config.langsmith.apiKey;
  process.env.LANGSMITH_PROJECT = config.langsmith.project;
  process.env.LANGCHAIN_PROJECT = config.langsmith.project;
  process.env.LANGSMITH_ENDPOINT = config.langsmith.endpoint;
  process.env.LANGCHAIN_ENDPOINT = config.langsmith.endpoint;
}

export type AppConfig = typeof config;