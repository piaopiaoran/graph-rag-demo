export interface TraceItem {
  node: string;
  label: string;
  status: "ok" | "error" | "skip";
  ms: number;
  summary: string;
  detail?: Record<string, unknown>;
}

export interface GraphNode {
  id: string;
  name: string;
  type: string;
  description?: string;
  mentions?: number;
  degree?: number;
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

export interface Evidence {
  id: string;
  channel: "vector" | "graph" | "path" | "fused";
  text: string;
  score: number;
  title?: string;
  docId?: string;
  ord?: number;
  ranks?: Record<string, number>;
  meta?: Record<string, unknown>;
}

export interface Citation {
  no: number;
  id: string;
  title: string;
  snippet: string;
  source: "vector" | "graph" | "path";
}

export interface LinkedEntity {
  id: string;
  name: string;
  type: string;
  score: number;
  via: string;
}

export interface QueryAnalysis {
  rewritten: string;
  keywords: string[];
  intent: string;
  neededHops: number;
}

export interface QueryResult {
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

export interface AlignedEntity {
  id: string;
  name: string;
  canonical: string;
  type: string;
  description: string;
  merged: boolean;
  sim: number;
}

export interface Triple {
  source: string;
  target: string;
  relation: string;
  description?: string;
  confidence?: number;
}

export interface IngestResult {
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

export interface Health {
  ok: boolean;
  services: { postgres: boolean; neo4j: boolean; redis: boolean };
  counts: { documents: number; chunks: number; entities: number; relations: number } | null;
  config: {
    tablePrefix: string;
    llmModel: string;
    embeddingModel: string;
    rerankModel: string;
    langsmith: boolean;
    rateLimitPerMin: number;
  };
}

export interface DocChunk {
  id: string;
  ord: number;
  content: string;
  char_count: number;
}

export interface DocDetail extends DocRow {
  content: string;
  updated_at?: string;
  chunks: DocChunk[];
}

export interface DocRow {
  id: string;
  title: string;
  source: string | null;
  char_count: number;
  chunk_count: number;
  entity_count: number;
  relation_count: number;
  status: string;
  created_at: string;
}

export interface RunRow {
  id: string;
  kind: string;
  status: string;
  question: string | null;
  answer: string | null;
  latency_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  trace: TraceItem[];
  created_at: string;
}