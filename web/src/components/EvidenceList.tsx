import { evidenceLabel } from "../lib/api";
import type { Evidence } from "../lib/types";

interface Props {
  items: Evidence[];
  title?: string;
  subtitle?: string;
}

const channelClass: Record<Evidence["channel"], string> = {
  vector: "blue",
  graph: "accent",
  path: "violet",
  fused: "warn",
};

export default function EvidenceList({ items, title = "召回证据", subtitle }: Props) {
  const max = Math.max(...items.map((i) => i.score), 0.0001);
  return (
    <div className="card">
      <div className="card-head">
        <span className="card-title">{title}</span>
        <span className="card-sub">{subtitle ?? `精排后保留 ${items.length} 条`}</span>
      </div>

      {items.length === 0 && <div className="empty">没有召回结果</div>}

      <div className="scroll">
        {items.map((it, i) => (
          <div className="evidence" key={`${it.id}-${i}`}>
            <div className="evidence-head">
              <span className="evidence-idx">E{i + 1}</span>
              <span className={`chip ${channelClass[it.channel]}`}>{evidenceLabel[it.channel]}</span>
              {it.title && <span className="chip">{it.title}</span>}
              <span className="chip mono">score {it.score.toFixed(3)}</span>
              {it.ranks && (
                <span className="chip mono">
                  {Object.entries(it.ranks)
                    .map(([k, v]) => `${k}#${v}`)
                    .join(" · ")}
                </span>
              )}
            </div>
            <div className="evidence-text">{it.text}</div>
            <div className="scorebar">
              <i style={{ width: `${Math.max(3, (it.score / max) * 100)}%` }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}