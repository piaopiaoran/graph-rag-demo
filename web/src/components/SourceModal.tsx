import { useEffect, useState } from "react";
import { getDoc } from "../lib/api";
import type { DocDetail } from "../lib/types";

interface Props {
  docId: string;
  /** 命中分块 id：能把正文里对应的那一段高亮出来 */
  chunkId?: string | null;
  onClose: () => void;
}

/**
 * 原文回看弹层：拿文档正文 + 分块，把命中的那一块在正文里高亮。
 * 证据卡片、答案引用、文档库都复用这一个组件。
 */
export default function SourceModal({ docId, chunkId, onClose }: Props) {
  const [doc, setDoc] = useState<DocDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeChunk, setActiveChunk] = useState<string | null>(chunkId ?? null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    getDoc(docId)
      .then((d) => {
        if (alive) setDoc(d);
      })
      .catch((e: Error) => {
        if (alive) setError(e.message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [docId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const hit = activeChunk ? doc?.chunks.find((c) => c.id === activeChunk) ?? null : null;
  const at = hit && doc ? doc.content.indexOf(hit.content) : -1;
  const before = at >= 0 && doc ? doc.content.slice(0, at) : "";
  const after = at >= 0 && hit && doc ? doc.content.slice(at + hit.content.length) : "";

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="modal-title">{doc?.title ?? "载入中…"}</div>
            <div className="row" style={{ marginTop: 6, gap: 6, flexWrap: "wrap" }}>
              <span className="chip mono">{docId.slice(0, 12)}</span>
              {doc && (
                <>
                  <span className="chip">{doc.char_count} 字</span>
                  <span className="chip">{doc.chunk_count} 块</span>
                  <span className="chip">
                    {doc.entity_count} 实体 / {doc.relation_count} 关系
                  </span>
                  {doc.source && <span className="chip blue">{doc.source}</span>}
                </>
              )}
              {hit && <span className="chip accent">命中第 {hit.ord + 1} 块</span>}
            </div>
          </div>
          <button className="btn sm ghost" onClick={onClose} aria-label="关闭">
            关闭
          </button>
        </div>

        {loading && <div className="empty">载入原文…</div>}
        {error && <div className="alert">原文读取失败：{error}</div>}

        {doc && (
          <div className="modal-body">
            <div className="src-text">
              {at >= 0 ? (
                <>
                  {before}
                  <mark className="src-hit">{hit?.content}</mark>
                  {after}
                </>
              ) : (
                <>
                  {doc.content}
                  {hit && (
                    <>
                      <div className="src-sep">命中片段（该块是按窗口切出来的，正文里位置未对齐）</div>
                      <mark className="src-hit">{hit.content}</mark>
                    </>
                  )}
                </>
              )}
            </div>

            <div className="src-chunks">
              <div className="card-sub" style={{ marginBottom: 6 }}>
                分块（{doc.chunks.length}）
              </div>
              {doc.chunks.map((c) => (
                <div
                  key={c.id}
                  className={`src-chunk ${activeChunk === c.id ? "on" : ""}`}
                  onClick={() => setActiveChunk(activeChunk === c.id ? null : c.id)}
                  title="点击在正文里高亮这一块"
                >
                  <span className="mono muted">#{c.ord}</span>
                  <span className="src-chunk-text">{c.content}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}