export type EntityType =
  | "Person"
  | "Org"
  | "Product"
  | "Concept"
  | "Event"
  | "Policy"
  | "Metric"
  | "Other";

/**
 * 三元组出处（provenance）。
 * 行业做法：在抽取当下就把「来源文档 / 来源分块 / 证据片段 / 偏移 / 出现次数」绑定到三元组上；
 * 跨窗口、跨文档合并去重时只取出处并集，不把来源抹掉。
 */
export interface Provenance {
  /** 来源文档 id 列表（跨文档合并后为并集） */
  docIds: string[];
  /** 来源分块 id 列表（并集，可锚回原文片段） */
  chunkIds: string[];
  /** 抽取窗口内支持该陈述的原文片段 */
  evidenceText?: string;
  /** 证据片段在所属分块内的字符偏移（近似，窗口起点） */
  startChar?: number;
  endChar?: number;
  /** 该陈述在原文中出现 / 被抽取到的次数 */
  mentions: number;
  /** 抽取器标识（模型 / 链路版本），便于审计与回滚 */
  extractor?: string;
  /** 抽取时间（ISO 字符串） */
  extractedAt?: string;
}

export interface Triple {
  source: string;
  target: string;
  relation: string;
  description?: string;
  confidence?: number;
  // —— 以下为行业标准出处字段，抽取当下绑定、合并时取并集 ——
  docIds?: string[];
  chunkIds?: string[];
  evidenceText?: string;
  startChar?: number;
  endChar?: number;
  mentions?: number;
  extractor?: string;
  extractedAt?: string;
}

export interface ExtractedEntity {
  name: string;
  type: EntityType;
  description?: string;
  // 实体同样记录出处分块 / 文档，用于 PG 侧双向链接（实体 ↔ 分块）
  chunkIds?: string[];
  docIds?: string[];
}

export interface ExtractionResult {
  entities: ExtractedEntity[];
  relations: Triple[];
}

export interface AlignedEntity {
  id: string;
  name: string;
  canonical: string;
  type: EntityType;
  description: string;
  merged: boolean;
  sim: number;
}

export interface Evidence {
  id: string;
  channel: "vector" | "graph" | "path" | "fused";
  text: string;
  score: number;
  title?: string;
  docId?: string;
  ord?: number;
  /** 每个通道的排名，用于给前端讲 RRF */
  ranks?: Record<string, number>;
  meta?: Record<string, unknown>;
}

export interface TraceItem {
  node: string;
  label: string;
  status: "ok" | "error" | "skip";
  ms: number;
  summary: string;
  detail?: Record<string, unknown>;
}

export interface QueryAnalysis {
  rewritten: string;
  keywords: string[];
  intent: "local" | "global" | "compare" | "unknown";
  neededHops: number;
}

export interface LinkedEntity {
  id: string;
  name: string;
  type: string;
  score: number;
  via: "alias" | "vector" | "exact";
}

export interface Citation {
  no: number;
  id: string;
  title: string;
  snippet: string;
  source: "vector" | "graph" | "path";
}

export interface QueryResultPayload {
  runId: string;
  question: string;
  answer: string;
  analysis: QueryAnalysis | null;
  entities: LinkedEntity[];
  evidence: Evidence[];
  citations: Citation[];
  graph: { nodes: GraphNode[]; edges: GraphEdge[] };
  trace: TraceItem[];
  stats: {
    latencyMs: number;
    promptTokens: number;
    completionTokens: number;
    rerankApplied: boolean;
    rerankFallback: boolean;
    widened: boolean;
  };
}

export interface GraphNode {
  id: string;
  name: string;
  type: string;
  description?: string;
  mentions?: number;
  degree?: number;
  /** 是否被问题命中（前端高亮） */
  hit?: boolean;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  type: string;
  description?: string;
  weight?: number;
}

export interface IngestResultPayload {
  docId: string;
  title: string;
  chunks: number;
  entities: number;
  relations: number;
  aliases: number;
  trace: TraceItem[];
  sampleEntities: AlignedEntity[];
  sampleRelations: Triple[];
  latencyMs: number;
}