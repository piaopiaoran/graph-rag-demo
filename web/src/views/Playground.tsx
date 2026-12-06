import { useState } from "react";
import AnswerCard from "../components/AnswerCard";
import EvidenceList from "../components/EvidenceList";
import GraphCanvas from "../components/GraphCanvas";
import PipelineTrace from "../components/PipelineTrace";
import SourceModal from "../components/SourceModal";
import { streamQuery } from "../lib/api";
import type { QueryResult, TraceItem } from "../lib/types";

const PRESETS = [
  "星海科技的退货政策和物流时效有什么关系？",
  "为什么星海科技从纯向量检索改成 Graph RAG？",
  "Graph RAG 的端到端延迟主要花在哪几个环节？",
  "面试官会怎么考察实体对齐能力？",
];

export default function Playground({ onNeedSeed }: { onNeedSeed: () => void }) {
  const [question, setQuestion] = useState(PRESETS[0]);
  const [topK, setTopK] = useState(8);
  const [hops, setHops] = useState(2);
  const [useRerank, setUseRerank] = useState(true);
  const [loading, setLoading] = useState(false);
  const [trace, setTrace] = useState<TraceItem[]>([]);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [source, setSource] = useState<{ docId: string; chunkId?: string } | null>(null);

  const ask = async () => {
    if (loading) return;
    setLoading(true);
    setError(null);
    setResult(null);
    setTrace([]);
    try {
      await streamQuery(
        { question, topK, hops, useRerank },
        {
          onNode: (item) => setTrace((prev) => [...prev, item]),
          onDone: (res) => setResult(res),
          onError: (msg) => setError(msg),
        }
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid-2">
      <div className="stack">
        <div className="card">
          <div className="card-head">
            <span className="card-title">提问</span>
            <span className="card-sub">SSE 流式，逐节点回放</span>
          </div>

          <textarea
            className="textarea"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void ask();
            }}
            placeholder="问点什么，比如：星海科技的退货政策和物流时效有什么关系？"
          />

          <div className="chip-row" style={{ marginTop: 10 }}>
            {PRESETS.map((p) => (
              <button
                key={p}
                className="chip"
                style={{ cursor: "pointer" }}
                onClick={() => setQuestion(p)}
                title={p}
              >
                {p.length > 20 ? `${p.slice(0, 20)}…` : p}
              </button>
            ))}
          </div>

          <div className="row" style={{ marginTop: 14 }}>
            <label className="hint">
              topK
              <input
                className="input"
                style={{ width: 64, marginLeft: 6, padding: "6px 8px" }}
                type="number"
                min={1}
                max={30}
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value))}
              />
            </label>
            <label className="hint">
              跳数
              <input
                className="input"
                style={{ width: 60, marginLeft: 6, padding: "6px 8px" }}
                type="number"
                min={1}
                max={3}
                value={hops}
                onChange={(e) => setHops(Number(e.target.value))}
              />
            </label>
            <label className="hint row" style={{ gap: 6 }}>
              <input type="checkbox" checked={useRerank} onChange={(e) => setUseRerank(e.target.checked)} />
              rerank
            </label>

            <button className="btn primary" onClick={() => void ask()} disabled={loading}>
              {loading ? <span className="spinner" /> : null}
              {loading ? "检索中…" : "检索并回答"}
            </button>
            <button className="btn ghost sm" onClick={onNeedSeed}>
              没有数据？导入样例
            </button>
          </div>

          {error && (
            <div className="alert" style={{ marginTop: 12 }}>
              {error}
            </div>
          )}
        </div>

        <PipelineTrace
          items={trace}
          loading={loading}
          hint="链路会随 SSE 事件逐个点亮：问题分析 → 实体链接 / 向量召回（并行）→ 子图扩展 → RRF 融合 → 精排 → 生成"
        />

        {result?.analysis && (
          <div className="card">
            <div className="card-head">
              <span className="card-title">检索规划</span>
              <span className="card-sub">analyze 节点产出</span>
            </div>
            <dl className="kv">
              <dt>改写后</dt>
              <dd>{result.analysis.rewritten}</dd>
              <dt>意图</dt>
              <dd>{result.analysis.intent} · {result.analysis.neededHops} 跳</dd>
              <dt>实体词</dt>
              <dd>{result.analysis.keywords.join(" / ") || "—"}</dd>
              <dt>命中实体</dt>
              <dd>
                {result.entities.map((e) => (
                  <span className="chip" key={e.id} style={{ marginRight: 5 }}>
                    {e.name} · {e.score.toFixed(2)}
                  </span>
                ))}
              </dd>
            </dl>
          </div>
        )}
      </div>

      <div className="stack">
        <AnswerCard
          result={result}
          loading={loading}
          onOpenSource={(docId, chunkId) => setSource({ docId, chunkId })}
        />

        {result && result.graph.nodes.length > 0 && (
          <div className="card">
            <div className="card-head">
              <span className="card-title">命中子图</span>
              <span className="card-sub">
                {result.graph.nodes.length} 节点 / {result.graph.edges.length} 边 · 点击查看节点
              </span>
            </div>
            <GraphCanvas
              nodes={result.graph.nodes}
              edges={result.graph.edges}
              height={300}
              selected={selected}
              onSelect={setSelected}
            />
            {selected && (
              <div className="hint" style={{ marginTop: 8 }}>
                已选中：{result.graph.nodes.find((n) => n.id === selected)?.name ?? selected}
              </div>
            )}
          </div>
        )}

        {result && (
          <EvidenceList
            items={result.evidence}
            onOpenSource={(docId, chunkId) => setSource({ docId, chunkId })}
          />
        )}
      </div>
      {source && (
        <SourceModal
          docId={source.docId}
          chunkId={source.chunkId}
          onClose={() => setSource(null)}
        />
      )}
    </div>
  );
}