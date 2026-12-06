import crypto from "node:crypto";

export const newId = (prefix = "") => prefix + crypto.randomBytes(12).toString("hex");

export const sha1 = (s: string) => crypto.createHash("sha1").update(s, "utf8").digest("hex");

/** 分块 id：PG 与 Neo4j 必须同源，统一从这里派生，避免两处拼法漂移 */
export const chunkId = (docId: string, ord: number) =>
  `c_${docId.slice(-8)}_${String(ord).padStart(3, "0")}`;

/** 字符串数组去重并集（出处合并用，保持稳定顺序） */
export const unionArrays = (...lists: Array<string[] | undefined>): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const x of list ?? []) {
      if (x && !seen.has(x)) {
        seen.add(x);
        out.push(x);
      }
    }
  }
  return out;
};

const CJK = /[\u4e00-\u9fff]/g;

/** 粗估 token：中文按字，英文按 4 字符。只用于预算提示，不追求精确 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjk = (text.match(CJK) ?? []).length;
  return cjk + Math.max(1, Math.ceil((text.length - cjk) / 4));
}

export function shorten(text: string, limit = 160): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  return t.length <= limit ? t : `${t.slice(0, limit - 1)}…`;
}

/** 实体名归一：全半角、大小写、空白、常见公司后缀。写入 entities.canonical */
export function normalizeName(name: string): string {
  let s = (name ?? "").normalize("NFKC").trim();
  s = s.replace(/[\s\u3000]+/g, " ");
  s = s.replace(/^[《》"'“”‘’()（）[\]【】.,;:!?。，；：！？]+|[《》"'“”‘’()（）[\]【】.,;:!?。，；：！？]+$/g, "");
  s = s
    .replace(/股份有限公司|有限责任公司|有限公司|集团|公司/g, "")
    .trim()
    .toLowerCase();
  return s || (name ?? "").trim().toLowerCase();
}

export function cosine(a: number[], b: number[]): number {
  if (!a?.length || !b?.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function dedup<T>(arr: T[], key: (x: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const it of arr) {
    const k = key(it);
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(it);
    }
  }
  return out;
}

/** Reciprocal Rank Fusion: Σ 1/(k+rank)，返回按分降序 */
export function rrfFuse(
  rankedLists: Record<string, string[]>,
  k = 60
): Array<{ id: string; score: number; ranks: Record<string, number> }> {
  const scores = new Map<string, number>();
  const ranks = new Map<string, Record<string, number>>();
  for (const [channel, ids] of Object.entries(rankedLists)) {
    ids.forEach((id, i) => {
      const rank = i + 1;
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank));
      const r = ranks.get(id) ?? {};
      r[channel] = rank;
      ranks.set(id, r);
    });
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id, score]) => ({ id, score, ranks: ranks.get(id) ?? {} }));
}

/** 从 LLM 输出里抠 JSON，容忍 ```json 围栏和前后废话 */
export function parseJsonLoose<T>(raw: string): T {
  let s = (raw ?? "").trim();
  s = s.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start >= 0 && end > start) s = s.slice(start, end + 1);
  return JSON.parse(s) as T;
}

/**
 * 抢救被 max_tokens 截断的 JSON：
 * 从尾部不断回退到上一个 `}`，每退一次尝试补齐括号再解析，最多 80 次。
 * 抽取场景下宁可拿到前几个实体，也不要整块丢弃。
 */
export function parseJsonSalvage<T>(raw: string): { data: T; salvaged: boolean } {
  try {
    return { data: parseJsonLoose<T>(raw), salvaged: false };
  } catch {
    const start = (raw ?? "").indexOf("{");
    if (start < 0) throw new Error("no json object in completion");
    const s = raw.slice(start);

    let cutEnd = s.length;
    for (let attempt = 0; attempt < 80; attempt++) {
      const idx = s.lastIndexOf("}", cutEnd - 1);
      if (idx < 0) break;
      const candidate = balance(s.slice(0, idx + 1).replace(/[,\s]+$/, ""));
      try {
        return { data: JSON.parse(candidate) as T, salvaged: true };
      } catch {
        cutEnd = idx;
      }
    }
    throw new Error("json truncated beyond repair");
  }
}

/** 按括号栈补齐闭合符（忽略字符串内部的括号） */
function balance(s: string): string {
  const stack: string[] = [];
  let inStr = false;
  let esc = false;
  for (const ch of s) {
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{" || ch === "[") stack.push(ch);
    else if (ch === "}" || ch === "]") stack.pop();
  }
  let out = s;
  for (let i = stack.length - 1; i >= 0; i--) out += stack[i] === "{" ? "}" : "]";
  return out;
}

export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[。！？!?；;\n])/)
    .map((s) => s.trim())
    .filter(Boolean);
}