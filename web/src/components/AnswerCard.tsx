import { Fragment } from "react";
import type { Citation, QueryResult } from "../lib/types";

interface Props {
  result: QueryResult | null;
  loading?: boolean;
}

/** 把 [E1] 这类引用渲染成可读的小标签 */
function renderAnswer(text: string) {
  const parts = text.split(/(\[E\d+\])/g);
  return parts.map((p, i) => {
    const m = /^\[E(\d+)\]$/.exec(p);
    if (m) {
      return (
        <span className="cite" key={i} title={`证据 E${m[1]}`}>
          E{m[1]}
        </span>
      );
    }
    return <Fragment key={i}>{p}</Fragment>;
  });
}

export default function AnswerCard({ result, loading }: Props) {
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
          </div>

          <div className="answer">{renderAnswer(result.answer)}</div>

          {result.citations.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <div className="card-sub" style={{ marginBottom: 6 }}>
                引用出处
              </div>
              <div className="chip-row">
                {result.citations.map((c: Citation) => (
                  <span className="chip" key={c.no} title={c.snippet}>
                    E{c.no} · {c.title}
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}