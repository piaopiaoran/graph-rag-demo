import { Fragment } from "react";
import type { Citation, QueryResult } from "../lib/types";

interface Props {
  result: QueryResult | null;
  loading?: boolean;
  /** 点引用看原文 */
  onOpenSource?: (docId: string, chunkId?: string) => void;
}

/** 把 [E1] 这类引用渲染成可点的小标签 */
function renderAnswer(text: string, onCite?: (no: number) => void) {
  const parts = text.split(/(\[E\d+\])/g);
  return parts.map((p, i) => {
    const m = /^\[E(\d+)\]$/.exec(p);
    if (m) {
      const no = Number(m[1]);
      return (
        <span
          className={`cite ${onCite ? "clickable" : ""}`}
          key={i}
          title={onCite ? `打开 E${no} 的原文` : `证据 E${no}`}
          onClick={onCite ? () => onCite(no) : undefined}
        >
          E{m[1]}
        </span>
      );
    }
    return <Fragment key={i}>{p}</Fragment>;
  });
}

export default function AnswerCard({ result, loading, onOpenSource }: Props) {
  /** 引用编号 → 证据 → 文档，只有正文证据才跳得过去 */
  const openCitation = (no: number) => {
    if (!onOpenSource || !result) return;
    const cite = result.citations.find((c) => c.no === no);
    if (!cite) return;
    const ev = result.evidence.find((e) => e.id === cite.id);
    if (ev?.docId) onOpenSource(ev.docId, ev.id);
  };

  const resolvable = (c: Citation) =>
    Boolean(result?.evidence.find((e) => e.id === c.id)?.docId);

  return (
    <div className="card">
      <div className="card-head">
        <span className="card-title">答案</span>
        {result && (
          <span className="card-sub">
            {result.stats.latencyMs}ms · 输入 {result.stats.promptTokens} / 输出{" "}
            {result.stats.completionTokens} tokens
          </span>
        )}
      </div>

      {loading && !result && <div className="empty">生成中…</div>}

      {!loading && !result && (
        <div className="empty">还没有答案。左侧输入问题后点「检索并回答」。</div>
      )}

      {result && (
        <>
          <div className="row" style={{ marginBottom: 10 }}>
            {result.stats.rerankApplied && <span className="chip accent">cross-encoder 精排</span>}
            {result.stats.rerankFallback && <span className="chip warn">rerank 降级启发式</span>}
            {result.stats.widened && <span className="chip warn">召回不足已放宽</span>}
            <span className="chip blue">{result.citations.length} 条引用</span>
            <span className="chip">{result.entities.length} 个命中实体</span>
            {onOpenSource && <span className="hint">点 [E1] 或下方出处看原文</span>}
          </div>

          <div className="answer">
            {renderAnswer(result.answer, onOpenSource ? openCitation : undefined)}
          </div>

          {result.citations.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <div className="card-sub" style={{ marginBottom: 6 }}>
                引用出处
              </div>
              <div className="chip-row">
                {result.citations.map((c: Citation) => {
                  const go = resolvable(c) && onOpenSource;
                  return (
                    <button
                      className={`chip ${go ? "link" : ""}`}
                      key={c.no}
                      title={c.snippet}
                      onClick={go ? () => openCitation(c.no) : undefined}
                      style={go ? undefined : { cursor: "default" }}
                    >
                      E{c.no} · {c.title}
                      {go ? " ↗" : ""}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}