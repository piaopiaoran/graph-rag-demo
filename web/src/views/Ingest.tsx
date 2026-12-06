import { useCallback, useEffect, useState } from "react";
import PipelineTrace from "../components/PipelineTrace";
import SourceModal from "../components/SourceModal";
import { deleteDoc, ingestDoc, listDocs, seedDocs } from "../lib/api";
import type { DocRow, IngestResult } from "../lib/types";

const PLACEHOLDER = `把一段业务文档粘进来，比如：
星海科技的退货政策要求用户签收后 7 天内申请……
文档会被切成块、抽成三元组、对齐实体后写进 Neo4j 与 pgvector。`;

export default function Ingest() {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [result, setResult] = useState<IngestResult | null>(null);
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await listDocs();
      setDocs(res.items);
    } catch {
      /* 后端没起时静默 */
    }
  }, []);

  useEffect(() => {
    void refresh();
    // 支持 ?doc=<id> 直接打开某篇原文，方便把链接发给别人
    const fromUrl = new URLSearchParams(window.location.search).get("doc");
    if (fromUrl) setSource(fromUrl);
  }, [refresh]);

  const submit = async () => {
    if (loading || text.trim().length < 20) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await ingestDoc({ title: title.trim() || undefined, text, source: "manual" });
      setResult(res);
      setText("");
      setTitle("");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const seed = async () => {
    if (seeding) return;
    setSeeding(true);
    setError(null);
    try {
      await seedDocs();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSeeding(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await deleteDoc(id);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="grid-2">
      <div className="stack">
        <div className="card">
          <div className="card-head">
            <span className="card-title">建图</span>
            <span className="card-sub">8 个 LangGraph 节点：清洗 → 切块 → 向量化 → 双写 → 抽取 → 对齐 → 写图 → 收尾</span>
          </div>

          <input
            className="input"
            placeholder="文档标题（可选）"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            style={{ marginBottom: 10 }}
          />
          <textarea
            className="textarea"
            style={{ minHeight: 220 }}
            placeholder={PLACEHOLDER}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />

          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn primary" onClick={() => void submit()} disabled={loading || text.trim().length < 20}>
              {loading ? <span className="spinner" /> : null}
              {loading ? "建图中…" : "开始建图"}
            </button>
            <button className="btn" onClick={() => void seed()} disabled={seeding}>
              {seeding ? "导入中…" : "导入 3 篇样例文档"}
            </button>
            <span className="hint">{text.length} 字</span>
          </div>

          {error && (
            <div className="alert" style={{ marginTop: 12 }}>
              {error}
            </div>
          )}
        </div>

        {result && (
          <div className="card">
            <div className="card-head">
              <span className="card-title">建图结果</span>
              <span className="card-sub">{result.latencyMs}ms</span>
            </div>
            <div className="grid-3" style={{ marginBottom: 12 }}>
              {[
                ["分块", result.chunks],
                ["实体", result.entities],
                ["关系", result.relations],
              ].map(([k, v]) => (
                <div key={String(k)} className="evidence" style={{ textAlign: "center" }}>
                  <div style={{ fontSize: 22, fontWeight: 700, color: "var(--accent)" }}>{String(v)}</div>
                  <div className="hint">{String(k)}</div>
                </div>
              ))}
            </div>
            <div className="row" style={{ marginBottom: 10 }}>
              <span className="chip accent">合并别名 {result.aliases} 个</span>
              <span className="chip mono">{result.docId}</span>
            </div>
            <div className="hint">实体对齐后写入的节点（前 12 个，merged 表示复用了已有节点）</div>
            <div style={{ marginTop: 6 }}>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>名称</th>
                    <th>类型</th>
                    <th>对齐</th>
                  </tr>
                </thead>
                <tbody>
                  {result.sampleEntities.map((e) => (
                    <tr key={e.id}>
                      <td>{e.name}</td>
                      <td className="mono muted">{e.type}</td>
                      <td className="mono">
                        {e.merged ? (
                          <span style={{ color: "var(--warn)" }}>merged {e.sim.toFixed(2)}</span>
                        ) : (
                          <span style={{ color: "var(--accent)" }}>new</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <div className="stack">
        <PipelineTrace
          items={result?.trace ?? []}
          loading={loading}
          hint="提交文本后，这里会展示建图管线每一步的耗时与产出"
        />

        <div className="card">
          <div className="card-head">
            <span className="card-title">文档库</span>
            <span className="card-sub">{docs.length} 篇</span>
          </div>
          {docs.length === 0 && <div className="empty">还没有文档，先导入样例或粘一段文本</div>}
          {docs.length > 0 && (
            <div className="scroll">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>标题</th>
                    <th>块</th>
                    <th>实体</th>
                    <th>关系</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id}>
                      <td>
                        {d.title}
                        <div className="mono muted" style={{ fontSize: 10.5 }}>
                          {d.id}
                        </div>
                      </td>
                      <td className="mono">{d.chunk_count}</td>
                      <td className="mono">{d.entity_count}</td>
                      <td className="mono">{d.relation_count}</td>
                      <td>
                        <button className="btn sm ghost" onClick={() => setSource(d.id)}>
                          原文
                        </button>
                        <button className="btn sm ghost" onClick={() => void remove(d.id)}>
                          删除
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {source && <SourceModal docId={source} onClose={() => setSource(null)} />}
    </div>
  );
}