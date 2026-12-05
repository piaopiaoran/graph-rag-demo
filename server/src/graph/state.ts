import { Annotation } from "@langchain/langgraph";
import type { Evidence, TraceItem } from "../types";

/** trace 是多节点并集，必须 concat；其余字段后写覆盖 */

export const QueryState = Annotation.Root({
  runId: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
  question: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
  topK: Annotation<number>({ reducer: (_a, b) => b, default: () => 8 }),
  hops: Annotation<number>({ reducer: (_a, b) => b, default: () => 2 }),
  useRerank: Annotation<boolean>({ reducer: (_a, b) => b ?? true, default: () => true }),

  analysis: Annotation<Record<string, unknown> | null>({
    reducer: (_a, b) => b,
    default: () => null,
  }),
  entities: Annotation<Array<Record<string, unknown>>>({
    reducer: (_a, b) => b ?? [],
    default: () => [],
  }),
  graphEvidence: Annotation<Evidence[]>({ reducer: (_a, b) => b ?? [], default: () => [] }),
  vectorEvidence: Annotation<Evidence[]>({ reducer: (_a, b) => b ?? [], default: () => [] }),
  fused: Annotation<Evidence[]>({ reducer: (_a, b) => b ?? [], default: () => [] }),
  reranked: Annotation<Evidence[]>({ reducer: (_a, b) => b ?? [], default: () => [] }),
  graph: Annotation<Record<string, unknown>>({ reducer: (_a, b) => b ?? {}, default: () => ({}) }),
  answer: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
  widened: Annotation<boolean>({ reducer: (_a, b) => b ?? false, default: () => false }),
  rerankApplied: Annotation<boolean>({ reducer: (_a, b) => b ?? false, default: () => false }),
  rerankFallback: Annotation<boolean>({ reducer: (_a, b) => b ?? false, default: () => false }),
  promptTokens: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
  completionTokens: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),

  /** 并行分支各写各的，必须并集 */
  trace: Annotation<TraceItem[]>({
    reducer: (a: TraceItem[], b: TraceItem[]) => (a ?? []).concat(b ?? []),
    default: () => [],
  }),
});

export type QueryStateType = typeof QueryState.State;

export const IngestState = Annotation.Root({
  docId: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
  title: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
  source: Annotation<string>({ reducer: (_a, b) => b ?? "", default: () => "" }),
  text: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
  chunkSize: Annotation<number>({ reducer: (_a, b) => b, default: () => 480 }),
  chunkOverlap: Annotation<number>({ reducer: (_a, b) => b, default: () => 80 }),

  chunks: Annotation<Array<{ ord: number; content: string; charCount: number }>>({
    reducer: (_a, b) => b ?? [],
    default: () => [],
  }),
  vectors: Annotation<number[][]>({ reducer: (_a, b) => b ?? [], default: () => [] }),
  extraction: Annotation<Record<string, unknown> | null>({
    reducer: (_a, b) => b,
    default: () => null,
  }),
  aligned: Annotation<Array<Record<string, unknown>>>({
    reducer: (_a, b) => b ?? [],
    default: () => [],
  }),
  aliasCount: Annotation<number>({ reducer: (_a, b) => b ?? 0, default: () => 0 }),
  entityCount: Annotation<number>({ reducer: (_a, b) => b ?? 0, default: () => 0 }),
  relationCount: Annotation<number>({ reducer: (_a, b) => b ?? 0, default: () => 0 }),
  promptTokens: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
  completionTokens: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
  error: Annotation<string>({ reducer: (_a, b) => b ?? "", default: () => "" }),

  trace: Annotation<TraceItem[]>({
    reducer: (a: TraceItem[], b: TraceItem[]) => (a ?? []).concat(b ?? []),
    default: () => [],
  }),
});

export type IngestStateType = typeof IngestState.State;