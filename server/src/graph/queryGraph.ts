import { END, START, StateGraph } from "@langchain/langgraph";
import { config } from "../config";
import { logRetrieval, saveRun } from "../db/pg";
import { chat, embedOne } from "../llm/client";
import { createLogger } from "../logger";
import { ANALYZE_SYSTEM, ANSWER_SYSTEM, answerUser } from "../prompts";
import { expandSubgraph, linkEntities } from "../rag/retriever";
import { rerankEvidence } from "../rag/rerank";
import { searchChunks } from "../rag/vectorStore";
import type {
  Citation,
  Evidence,
  GraphEdge,
  GraphNode,
  LinkedEntity,
  QueryAnalysis,
  QueryResultPayload,
} from "../types";
import { clamp, dedup, estimateTokens, parseJsonLoose, rrfFuse, shorten } from "../utils";
import { QueryState, type QueryStateType } from "./state";

const log = createLogger("query");

const step = (
  node: string,
  label: string,
  t0: number,
  summary: string,
  detail?: Record<string, unknown>
) => ({ trace: [{ node, label, status: "ok" as const, ms: Date.now() - t0, summary, detail }] });

function fallbackAnalysis(question: string): QueryAnalysis {
  const keywords = dedup(
    question
      .split(/[\s,，。;；:：、！？!?（）()"“”'']+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2 && s.length <= 20),
    (s) => s
  ).slice(0, 6);
  return { rewritten: question, keywords, intent: "unknown", neededHops: 1 };
}

/* ---------------- 1. 问题分析（改写 + 实体词 + 跳数规划） ---------------- */
async function analyze(state: QueryStateType) {
  const t0 = Date.now();
  let analysis = fallbackAnalysis(state.question);
  let promptTokens = 0;
  let completionTokens = 0;

  try {
    const res = await chat(
      [
        { role: "system", content: ANALYZE_SYSTEM },
        { role: "user", content: state.question },
      ],
      { json: true, temperature: 0 }
    );
    promptTokens = res.promptTokens;
    completionTokens = res.completionTokens;
    const raw = parseJsonLoose<Partial<QueryAnalysis>>(res.text);
    analysis = {
      rewritten: raw.rewritten?.trim() || state.question,
      keywords: Array.isArray(raw.keywords) ? raw.keywords.filter(Boolean).slice(0, 6) : analysis.keywords,
      intent: (raw.intent as QueryAnalysis["intent"]) ?? "unknown",
      neededHops: clamp(Number(raw.neededHops ?? 1), 1, 3),
    };
  } catch (e) {
    log.warn("analyze fallback", (e as Error).message);
  }

  return {
    analysis: analysis as unknown as Record<string, unknown>,
    promptTokens,
    completionTokens,
    ...step("analyze", "问题分析", t0, `路由 ${analysis.intent} ／ ${analysis.neededHops} 跳`, {
      rewritten: analysis.rewritten,
      keywords: analysis.keywords,
    }),
  };
}

/* ---------------- 2A. 实体链接（并行分支 A） ---------------- */
async function link(state: QueryStateType) {
  const t0 = Date.now();
  const analysis = state.analysis as unknown as QueryAnalysis;
  const entities = await linkEntities(analysis.rewritten || state.question, analysis.keywords ?? []);
  return {
    entities: entities as unknown as Array<Record<string, unknown>>,
    ...step("linkEntities", "实体链接", t0, `命中 ${entities.length} 个图谱节点`, {
      hits: entities.slice(0, 6).map((e) => `${e.name}(${e.type}, ${e.score.toFixed(2)})`),
    }),
  };
}

/* ---------------- 2B. 子图扩展 ---------------- */
async function graphExpand(state: QueryStateType) {
  const t0 = Date.now();
  const analysis = state.analysis as unknown as QueryAnalysis;
  const entities = state.entities as unknown as LinkedEntity[];
  const hops = analysis?.neededHops ?? state.hops;

  if (!entities.length) {
    return {
      graphEvidence: [] as Evidence[],
      graph: { nodes: [], edges: [] },
      ...step("graphExpand", "子图扩展", t0, "无命中实体，跳过图检索"),
    };
  }

  const sub = await expandSubgraph(entities.map((e) => e.id), hops);
  return {
    graphEvidence: [...sub.chunks, ...sub.facts],
    graph: { nodes: sub.nodes, edges: sub.edges } as unknown as Record<string, unknown>,
    ...step("graphExpand", "子图扩展", t0, `${hops} 跳内 ${sub.nodes.length} 节点 / ${sub.edges.length} 边`, {
      facts: sub.facts.slice(0, 5).map((f) => f.text),
    }),
  };
}

/* ---------------- 2C. 向量召回（并行分支 B） ---------------- */
async function vectorRecall(state: QueryStateType) {
  const t0 = Date.now();
  const analysis = state.analysis as unknown as QueryAnalysis;
  const qv = await embedOne(analysis.rewritten || state.question);
  const rows = await searchChunks(qv, state.topK);
  const evidence: Evidence[] = rows.map((r) => ({
    id: r.id,
    channel: "vector",
    text: r.content,
    score: Number(r.score),
    title: r.title,
    docId: r.doc_id,
    ord: r.ord,
  }));
  return {
    vectorEvidence: evidence,
    ...step("vectorRecall", "向量召回", t0, `pgvector 取回 ${evidence.length} 个 chunk`, {
      top: evidence.slice(0, 3).map((e) => `${shorten(e.text, 40)} (${e.score.toFixed(3)})`),
    }),
  };
}

/* ---------------- 3. RRF 融合 ---------------- */
function fuse(state: QueryStateType) {
  const t0 = Date.now();
  const vec = state.vectorEvidence ?? [];
  const graph = state.graphEvidence ?? [];
  const pool = new Map<string, Evidence>();
  for (const e of [...vec, ...graph]) if (!pool.has(e.id)) pool.set(e.id, e);

  const ranked = rrfFuse(
    { vector: vec.map((e) => e.id), graph: graph.map((e) => e.id) },
    config.retrieval.rrfK
  );
  const fused: Evidence[] = [];
  for (const { id, score, ranks } of ranked) {
    const base = pool.get(id);
    if (!base) continue;
    // 保留原始通道（vector/graph/path），融合信息放在 ranks 里，方便前端展示与路径保底判断
    fused.push({ ...base, score, ranks });
  }
  const top = fused.slice(0, Math.max(12, state.topK * 2));

  const overlap = vec.filter((e) => graph.some((g) => g.id === e.id)).length;
  return {
    fused: top,
    ...step("fuse", "RRF 融合", t0, `两路共 ${pool.size} 条，去重后 ${top.length} 条（交集 ${overlap}）`, {
      k: config.retrieval.rrfK,
      top: top.slice(0, 5).map((e) => `${e.id} rrf=${e.score.toFixed(4)} ${JSON.stringify(e.ranks)}`),
    }),
  };
}

function needWiden(state: QueryStateType): "widen" | "rerank" {
  const enough = (state.fused ?? []).length >= Math.max(4, Math.ceil(state.topK / 2));
  return !enough && !state.widened ? "widen" : "rerank";
}

/* ---------------- 3.5 条件兜底：召回不足时放大一档 ---------------- */
async function widen(state: QueryStateType) {
  const t0 = Date.now();
  const analysis = state.analysis as unknown as QueryAnalysis;
  const entities = state.entities as unknown as LinkedEntity[];
  const nextK = state.topK * 2;
  const nextHops = clamp((analysis?.neededHops ?? state.hops) + 1, 1, 3);

  const qv = await embedOne(analysis.rewritten || state.question);
  const rows = await searchChunks(qv, nextK);
  const extraVec: Evidence[] = rows.map((r) => ({
    id: r.id,
    channel: "vector",
    text: r.content,
    score: Number(r.score),
    title: r.title,
    docId: r.doc_id,
    ord: r.ord,
  }));

  const sub = entities.length ? await expandSubgraph(entities.map((e) => e.id), nextHops) : null;

  return {
    widened: true,
    topK: nextK,
    vectorEvidence: [...(state.vectorEvidence ?? []), ...extraVec],
    graphEvidence: [...(state.graphEvidence ?? []), ...((sub?.chunks ?? []) as Evidence[]), ...((sub?.facts ?? []) as Evidence[])],
    ...step("widen", "召回不足·放宽", t0, `topK→${nextK}，跳数→${nextHops}`, { reason: "fused < 阈值" }),
  };
}

/* ---------------- 4. 精排 ---------------- */
async function rerankNode(state: QueryStateType) {
  const t0 = Date.now();
  const analysis = state.analysis as unknown as QueryAnalysis;
  const candidates = state.fused ?? [];
  if (!state.useRerank || candidates.length === 0) {
    return {
      reranked: candidates.slice(0, 8),
      ...step("rerank", "精排", t0, "已关闭 rerank，沿用 RRF 顺序"),
    };
  }
  const out = await rerankEvidence(analysis.rewritten || state.question, candidates, 8);

  // 结构证据保底：cross-encoder 偏爱长文本，容易把关系路径全挤掉，
  // 而路径恰恰是 Graph RAG 的价值所在，这里固定保留 top-2。
  let items = out.items;
  let reserved = 0;
  if (!items.some((e) => e.channel === "path")) {
    const paths = candidates.filter((e) => e.channel === "path").slice(0, 2);
    if (paths.length) {
      items = [...paths.map((p) => ({ ...p, score: Math.max(p.score, 0.35) })), ...items];
      reserved = paths.length;
    }
  }

  return {
    reranked: items,
    rerankApplied: out.applied,
    rerankFallback: out.fallback,
    ...step("rerank", "cross-encoder 精排", t0, `${out.note}${reserved ? `，结构证据保底 ${reserved} 条` : ""}`, {
      mode: out.fallback ? "heuristic" : "api",
      top: items.slice(0, 4).map((e) => `${e.id} ${e.score.toFixed(3)}`),
    }),
  };
}

/* ---------------- 5. 生成 ---------------- */
async function generate(state: QueryStateType) {
  const t0 = Date.now();
  const items = state.reranked ?? [];
  const graph = state.graph as unknown as { nodes?: GraphNode[]; edges?: GraphEdge[] };

  // 上下文预算：按 token 上限截断，避免长文档把 max_tokens 吃光
  const budget = config.agent.globalTokenBudget;
  let used = 0;
  const picked: Evidence[] = [];
  for (const e of items) {
    const cost = estimateTokens(e.text);
    if (used + cost > budget) break;
    used += cost;
    picked.push(e);
  }

  const blocks = picked
    .map((e, i) => `[E${i + 1}] (${e.channel}${e.title ? `｜${e.title}` : ""}) ${e.text}`)
    .join("\n\n");
  const facts = picked
    .filter((e) => e.channel === "path")
    .map((e) => `- ${e.text}`)
    .join("\n");

  const res = await chat(
    [
      { role: "system", content: ANSWER_SYSTEM },
      { role: "user", content: answerUser(state.question, blocks, facts) },
    ],
    { temperature: 0.1 }
  );

  return {
    answer: res.text.trim(),
    promptTokens: res.promptTokens,
    completionTokens: res.completionTokens,
    ...step("generate", "答案生成", t0, `${res.text.length} 字，引用 ${picked.length} 条证据`, {
      contextTokens: used,
      nodesInGraph: graph.nodes?.length ?? 0,
    }),
  };
}

/* ---------------- 6. 落库 ---------------- */
async function finalize(state: QueryStateType) {
  const t0 = Date.now();
  const items = state.reranked ?? [];
  const citations: Citation[] = items.map((e, i) => ({
    no: i + 1,
    id: e.id,
    title: e.title ?? (e.channel === "path" ? "图谱事实" : "知识片段"),
    snippet: shorten(e.text, 120),
    source: e.channel === "path" ? "path" : e.channel === "graph" ? "graph" : "vector",
  }));

  await saveRun(state.runId, "query", {
    question: state.question,
    answer: state.answer,
    promptTokens: state.promptTokens,
    completionTokens: state.completionTokens,
    trace: state.trace,
    result: { citations: citations.length, fused: state.fused?.length ?? 0 },
  });
  await logRetrieval(state.runId, "vector", (state.vectorEvidence ?? []).map((e) => ({ id: e.id, score: e.score })));
  await logRetrieval(state.runId, "graph", (state.graphEvidence ?? []).map((e) => ({ id: e.id, score: e.score })));
  await logRetrieval(
    state.runId,
    "rerank",
    items.map((e) => ({ id: e.id, score: e.score, payload: { ranks: e.ranks } }))
  );

  return step("persist", "落库与引用", t0, `写入 run + 召回明细，${citations.length} 条引用`);
}

const builder: any = new StateGraph(QueryState)
  .addNode("analyze", analyze)
  .addNode("linkEntities", link)
  .addNode("graphExpand", graphExpand)
  .addNode("vectorRecall", vectorRecall)
  .addNode("fuse", fuse)
  .addNode("widen", widen)
  .addNode("rerank", rerankNode)
  .addNode("generate", generate)
  .addNode("persist", finalize)
  .addEdge(START, "analyze")
  // 并行：实体链接链路 与 纯向量召回链路 同时开跑
  .addEdge("analyze", "linkEntities")
  .addEdge("analyze", "vectorRecall")
  .addEdge("linkEntities", "graphExpand")
  .addEdge(["graphExpand", "vectorRecall"], "fuse")
  .addConditionalEdges("fuse", needWiden, { widen: "widen", rerank: "rerank" })
  .addEdge("widen", "fuse")
  .addEdge("rerank", "generate")
  .addEdge("generate", "persist")
  .addEdge("persist", END);

export const queryGraph = builder.compile();

export function buildPayload(state: QueryStateType, runId: string, latencyMs: number): QueryResultPayload {
  const items = state.reranked ?? [];
  const graph = (state.graph ?? {}) as { nodes?: GraphNode[]; edges?: GraphEdge[] };
  return {
    runId,
    question: state.question,
    answer: state.answer,
    analysis: (state.analysis as unknown as QueryAnalysis) ?? null,
    entities: (state.entities as unknown as LinkedEntity[]) ?? [],
    evidence: items,
    citations: items.map((e, i) => ({
      no: i + 1,
      id: e.id,
      title: e.title ?? (e.channel === "path" ? "图谱事实" : "知识片段"),
      snippet: shorten(e.text, 120),
      source: e.channel === "path" ? "path" : e.channel === "graph" ? "graph" : "vector",
    })),
    graph: { nodes: graph.nodes ?? [], edges: graph.edges ?? [] },
    trace: state.trace,
    stats: {
      latencyMs,
      promptTokens: state.promptTokens,
      completionTokens: state.completionTokens,
      rerankApplied: Boolean(state.rerankApplied),
      rerankFallback: Boolean(state.rerankFallback),
      widened: Boolean(state.widened),
    },
  };
}