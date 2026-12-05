import type { TraceItem } from "../lib/types";

interface Props {
  items: TraceItem[];
  loading?: boolean;
  hint?: string;
}

/** 链路时序：每个 LangGraph 节点一行，收到即点亮 */
export default function PipelineTrace({ items, loading, hint }: Props) {
  return (
    <div className="card">
      <div className="card-head">
        <span className="card-title">执行链路</span>
        <span className="card-sub">
          {loading ? "LangGraph 正在推进…" : `${items.length} 个节点`}
        </span>
      </div>

      {items.length === 0 && !loading && (
        <div className="empty">{hint ?? "提个问题，这里会逐节点回放 LangGraph 的执行过程"}</div>
      )}

      <div className="trace">
        {items.map((it, i) => (
          <div key={`${it.node}-${i}`} className={`trace-item on ${it.status === "error" ? "running" : ""}`}>
            <div className="trace-node">{i + 1}</div>
            <div className="trace-body">
              <div className="trace-title">
                <span className="trace-name">{it.label}</span>
                <span className="mono muted">{it.node}</span>
                <span className="trace-ms">{it.ms}ms</span>
              </div>
              <div className="trace-summary">{it.summary}</div>
              {it.detail && Object.keys(it.detail).length > 0 && (
                <div className="trace-detail">{JSON.stringify(it.detail, null, 1)}</div>
              )}
            </div>
          </div>
        ))}

        {loading && (
          <div className="trace-item on running">
            <div className="trace-node">·</div>
            <div className="trace-body">
              <div className="trace-title">
                <span className="trace-name">执行中</span>
              </div>
              <div className="trace-summary muted">等待下一个节点回传…</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}