import { splitSentences } from "../utils";

export interface Chunk {
  ord: number;
  content: string;
  charCount: number;
}

/**
 * 段落优先 + 句子兜底的贪心切分。
 * 之所以不用"固定字符数硬切"：会切断实体名和关系，抽取质量直接崩。
 */
export function chunkText(
  text: string,
  size: number,
  overlap: number
): Chunk[] {
  const clean = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!clean) return [];

  const paragraphs = clean.split(/\n{2,}/);
  const units: string[] = [];
  for (const p of paragraphs) {
    if (p.length <= size) {
      units.push(p);
    } else {
      units.push(...splitSentences(p));
    }
  }

  const chunks: Chunk[] = [];
  let buf = "";
  const flush = () => {
    const content = buf.trim();
    if (content.length >= 20) {
      chunks.push({ ord: chunks.length, content, charCount: content.length });
    }
    // 尾句作为下一块的开头，保证跨块语义连续
    if (overlap > 0 && content.length > overlap) {
      buf = content.slice(-overlap);
    } else {
      buf = "";
    }
  };

  for (const u of units) {
    if (!u) continue;
    if (buf.length + u.length + 1 > size && buf.length > 0) flush();
    if (u.length > size * 1.6) {
      // 超长单句：按 size 硬切，至少不丢内容
      for (let i = 0; i < u.length; i += size - overlap) {
        chunks.push({
          ord: chunks.length,
          content: u.slice(i, i + size),
          charCount: Math.min(size, u.length - i),
        });
      }
      buf = "";
      continue;
    }
    buf = buf ? `${buf}\n${u}` : u;
  }
  if (buf.trim().length >= 20) {
    chunks.push({ ord: chunks.length, content: buf.trim(), charCount: buf.trim().length });
  }
  return chunks;
}