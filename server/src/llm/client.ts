import OpenAI from "openai";
import { config } from "../config";
import { log } from "../logger";
import { createLogger } from "../logger";

const llog = createLogger("llm");

export const openai = new OpenAI({
  apiKey: config.llm.apiKey,
  baseURL: config.llm.baseUrl,
  timeout: config.llm.timeoutMs,
  maxRetries: config.llm.maxRetries,
});

export interface ChatResult {
  text: string;
  promptTokens: number;
  completionTokens: number;
}

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export async function chat(
  messages: ChatMessage[],
  opts: {
    json?: boolean;
    temperature?: number;
    maxTokens?: number;
    model?: string;
    /** 记忆蒸馏场景用独立凭据，留空回退 LLM_* */
    distill?: boolean;
  } = {}
): Promise<ChatResult> {
  const model = opts.model ?? (opts.distill ? config.distill.model ?? config.llm.model : config.llm.model);
  const payload: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming = {
    model,
    messages,
    temperature: opts.temperature ?? (opts.distill ? config.distill.temperature : config.llm.temperature),
    max_tokens: opts.maxTokens ?? config.llm.maxTokens,
  };
  if (opts.json) payload.response_format = { type: "json_object" };

  const t0 = Date.now();
  try {
    const res = await openai.chat.completions.create(payload);
    const text = res.choices[0]?.message?.content ?? "";
    const usage = res.usage;
    llog.info(`chat ok model=${model} ms=${Date.now() - t0} tokens=${usage?.total_tokens ?? "?"}`);
    return {
      text,
      promptTokens: usage?.prompt_tokens ?? 0,
      completionTokens: usage?.completion_tokens ?? 0,
    };
  } catch (e) {
    // json_object 不是所有兼容网关都支持，降级重试一次纯文本
    if (opts.json) {
      llog.warn("json mode failed, retry as plain text", (e as Error).message);
      return chat(messages, { ...opts, json: false });
    }
    throw e;
  }
}

/** bge-m3，1024 维。硅基流动 / OpenAI 兼容，按 batchSize 切批 */
export async function embed(texts: string[]): Promise<number[][]> {
  if (!texts.length) return [];
  const out: number[][] = [];
  const bs = Math.max(1, config.embedding.batchSize);
  for (let i = 0; i < texts.length; i += bs) {
    const batch = texts.slice(i, i + bs);
    const res = await fetch(`${config.embedding.baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.embedding.apiKey}`,
      },
      body: JSON.stringify({ model: config.embedding.model, input: batch, encoding_format: "float" }),
    });
    if (!res.ok) {
      throw new Error(`embedding failed ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as { data: Array<{ index: number; embedding: number[] }> };
    const sorted = [...data.data].sort((a, b) => a.index - b.index);
    for (const d of sorted) out.push(d.embedding);
  }
  if (out[0] && out[0].length !== config.embedding.dims) {
    log.warn(`embedding dims ${out[0].length} != configured ${config.embedding.dims}`);
  }
  return out;
}

export async function embedOne(text: string): Promise<number[]> {
  const [v] = await embed([text]);
  return v;
}

export interface RerankHit {
  index: number;
  score: number;
}

/** cross-encoder 重排；异常时抛错，由调用方降级 */
export async function rerank(
  query: string,
  documents: string[],
  topN?: number
): Promise<RerankHit[]> {
  if (!documents.length) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.rerank.timeoutMs);
  try {
    const res = await fetch(`${config.rerank.baseUrl}/rerank`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.rerank.apiKey}`,
      },
      body: JSON.stringify({
        model: config.rerank.model,
        query,
        documents,
        top_n: topN ?? documents.length,
        return_documents: false,
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`rerank ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as {
      results?: Array<{ index: number; relevance_score?: number; score?: number }>;
      data?: Array<{ index: number; relevance_score?: number; score?: number }>;
    };
    const list = data.results ?? data.data ?? [];
    return list
      .map((r) => ({ index: r.index, score: Number(r.relevance_score ?? r.score ?? 0) }))
      .sort((a, b) => b.score - a.score);
  } finally {
    clearTimeout(timer);
  }
}

export async function pingLlm(): Promise<boolean> {
  try {
    const r = await chat([{ role: "user", content: "ping" }], { maxTokens: 8 });
    return Boolean(r.text);
  } catch {
    return false;
  }
}