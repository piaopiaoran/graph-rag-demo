export type EntityType =
  | "Person"
  | "Org"
  | "Product"
  | "Concept"
  | "Event"
  | "Policy"
  | "Metric"
  | "Other";

export interface Triple {
  source: string;
  target: string;
  relation: string;
  description?: string;
  confidence?: number;
}

export interface ExtractedEntity {
  name: string;
  type: EntityType;
  description?: string;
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