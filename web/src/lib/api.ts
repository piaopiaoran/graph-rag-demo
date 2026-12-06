import type {
  DocDetail,
  DocRow,
  Evidence,
  GraphEdge,
  GraphNode,
  Health,
  IngestResult,
  QueryResult,
  RunRow,
  TraceItem,
} from "./types";

const BASE = "/api";

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${url}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const msg =
      (data as { message?: string; error?: string })?.message ??
      (data as { error?: string })?.error ??
      `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export const getHealth = () => json<Health>("/health");

export const ingestDoc = (body: { title?: string; text: string; source?: string }) =>
  json<IngestResult>("/documents", { method: "POST", body: JSON.stringify(body) });

export const listDocs = () => json<{ items: DocRow[] }>("/documents");

/** 原文回看：文档正文 + 分块 */
export const getDoc = (id: string) => json<DocDetail>(`/documents/${encodeURIComponent(id)}`);

export const deleteDoc = (id: string) => json<{ deleted: string }>(`/documents/${id}`, { method: "DELETE" });

export const seedDocs = () => json<{ ok: boolean; docs: unknown[] }>("/seed", { method: "POST" });

export const graphOverview = (limit = 80) =>
  json<{ nodes: GraphNode[]; edges: GraphEdge[] }>(`/graph/overview?limit=${limit}`);

export const graphStats = () =>
  json<{
    neo4j: { entities: number; relations: number; chunks: number };
    postgres: { documents: number; chunks: number; entities: number; relations: number };
  }>("/graph/stats");

export const searchEntities = (q: string) =>
  json<{ items: Array<{ id: string; name: string; type: string; description: string; mentions: number }> }>(
    `/graph/search?q=${encodeURIComponent(q)}`
  );

export const listRuns = (limit = 20) => json<{ items: RunRow[] }>(`/runs?limit=${limit}`);

export const runLogs = (id: string) =>
  json<{ items: Array<{ channel: string; ref_id: string; rank: number; score: number }> }>(`/runs/${id}/logs`);

export const queryOnce = (body: { question: string; topK?: number; hops?: number; useRerank?: boolean }) =>
  json<QueryResult>("/query", { method: "POST", body: JSON.stringify(body) });

/** SSE：逐节点推送，UI 边收边点亮 */
export async function streamQuery(
  body: { question: string; topK?: number; hops?: number; useRerank?: boolean },
  handlers: {
    onNode?: (item: TraceItem) => void;
    onDone?: (result: QueryResult) => void;
    onError?: (message: string) => void;
  }
): Promise<void> {
  const res = await fetch(`${BASE}/query/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    handlers.onError?.(`HTTP ${res.status}: ${await res.text()}`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const dispatch = (raw: string) => {
    const lines = raw.split("\n");
    let event = "message";
    let data = "";
    for (const line of lines) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (!data) return;
    try {
      const parsed = JSON.parse(data);
      if (event === "node") handlers.onNode?.(parsed as TraceItem);
      else if (event === "done") handlers.onDone?.(parsed as QueryResult);
      else if (event === "error") handlers.onError?.(parsed.message ?? "unknown error");
    } catch {
      /* 忽略半包 */
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx = buffer.indexOf("\n\n");
    while (idx >= 0) {
      dispatch(buffer.slice(0, idx));
      buffer = buffer.slice(idx + 2);
      idx = buffer.indexOf("\n\n");
    }
  }
  if (buffer.trim()) dispatch(buffer);
}

export const evidenceLabel: Record<Evidence["channel"], string> = {
  vector: "向量",
  graph: "图谱出处",
  path: "关系路径",
  fused: "融合",
};