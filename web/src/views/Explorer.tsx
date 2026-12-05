import { useCallback, useEffect, useMemo, useState } from "react";
import GraphCanvas, { TYPE_COLORS } from "../components/GraphCanvas";
import { graphOverview, graphStats, searchEntities } from "../lib/api";
import type { GraphEdge, GraphNode } from "../lib/types";

interface Stats {
  neo4j: { entities: number; relations: number; chunks: number };
  postgres: { documents: number; chunks: number; entities: number; relations: number };
}

export default function Explorer() {
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [keyword, setKeyword] = useState("");
  const [hits, setHits] = useState<Array<{ id: string; name: string; type: string; description: string; mentions: number }>>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [g, s] = await Promise.all([graphOverview(80), graphStats()]);
      setNodes(g.nodes);
      setEdges(g.edges);
      setStats(s);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const search = async () => {
    if (!keyword.trim()) return;
    try {
      const res = await searchEntities(keyword.trim());
      setHits(res.items);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const current = useMemo(() => nodes.find((n) => n.id === selected) ?? null, [nodes, selected]);

  const neighbors = useMemo(() => {
    if (!selected) return [];
    return edges
      .filter((e) => e.source === selected || e.target === selected)
      .map((e) => {
        const otherId = e.source === selected ? e.target : e.source;
        const other = nodes.find((n) => n.id === otherId);
        return { edge: e, node: other, dir: e.source === selected ? "→" : "←" };
      })
      .filter((x) => x.node);
  }, [edges, nodes, selected]);

  return (
    <div className="stack">
      <div className="grid-3">
        {[
          ["图谱实体", stats?.neo4j.entities ?? 0, "Neo4j :Entity"],
          ["图谱关系", stats?.neo4j.relations ?? 0, "Neo4j -[:REL]->"],
          ["向量分块", stats?.postgres.chunks ?? 0, "pgvector vector(1024)"],
        ].map(([label, value, sub]) => (
          <div className="card" key={String(label)}>
            <div className="card-sub">{String(sub)}</div>
            <div style={{ fontSize: 26, fontWeight: 700, letterSpacing: 0.5 }}>{String(value)}</div>
            <div className="hint">{String(label)}</div>
          </div>
        ))}
      </div>

      {error && <div className="alert">{error}</div>}

      <div className="grid-2">
        <div className="card">
          <div className="card-head">
            <span className="card-title">全局图谱</span>
            <span className="card-sub">
              取度最高的 {nodes.length} 个节点 · 点击选中查看邻居
            </span>
          </div>
          {nodes.length === 0 ? (
            <div className="empty">图里还没有节点，去「建图」页导入文档</div>
          ) : (
            <GraphCanvas nodes={nodes} edges={edges} height={440} selected={selected} onSelect={setSelected} />
          )}
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn sm" onClick={() => void load()}>
              重新加载
            </button>
            <span className="hint">节点大小 = 度数，颜色 = 实体类型</span>
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-head">
              <span className="card-title">实体检索</span>
              <span className="card-sub">ILIKE 模糊匹配（走 canonical 与 name）</span>
            </div>
            <div className="row">
              <input
                className="input"
                style={{ flex: 1 }}
                placeholder="输入实体名，如 星海科技"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void search();
                }}
              />
              <button className="btn" onClick={() => void search()}>
                搜索
              </button>
            </div>
            {hits.length > 0 && (
              <div style={{ marginTop: 10 }}>
                {hits.map((h) => (
                  <div
                    key={h.id}
                    className="evidence"
                    style={{ cursor: "pointer" }}
                    onClick={() => setSelected(h.id)}
                  >
                    <div className="evidence-head">
                      <span className="chip accent">{h.type}</span>
                      <strong>{h.name}</strong>
                      <span className="chip mono">mentions {h.mentions}</span>
                    </div>
                    <div className="evidence-text">{h.description || "（无描述）"}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-head">
              <span className="card-title">节点详情</span>
              <span className="card-sub">{current ? current.type : "未选中"}</span>
            </div>
            {!current && <div className="empty">在左侧图上点一个节点，或从实体检索里选</div>}
            {current && (
              <>
                <div className="row" style={{ marginBottom: 8 }}>
                  <span
                    className="chip"
                    style={{ color: TYPE_COLORS[current.type] ?? TYPE_COLORS.Other, borderColor: "currentColor" }}
                  >
                    {current.type}
                  </span>
                  <strong>{current.name}</strong>
                  <span className="chip mono">degree {current.degree ?? 0}</span>
                </div>
                <div className="hint" style={{ marginBottom: 10 }}>
                  {current.description || "（该节点没有描述）"}
                </div>
                <div className="mono muted" style={{ fontSize: 10.5, marginBottom: 6 }}>
                  {current.id}
                </div>
                <div className="scroll" style={{ maxHeight: 240 }}>
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>方向</th>
                        <th>关系</th>
                        <th>邻居</th>
                      </tr>
                    </thead>
                    <tbody>
                      {neighbors.map(({ edge, node, dir }) => (
                        <tr key={`${edge.id}-${dir}`}>
                          <td className="mono">{dir}</td>
                          <td className="mono" style={{ color: "var(--blue)" }}>
                            {edge.type}
                          </td>
                          <td>{node?.name}</td>
                        </tr>
                      ))}
                      {neighbors.length === 0 && (
                        <tr>
                          <td colSpan={3} className="muted">
                            没有关系边
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}