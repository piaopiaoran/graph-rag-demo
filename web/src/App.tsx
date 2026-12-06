import { useCallback, useEffect, useState } from "react";
import { getHealth, seedDocs } from "./lib/api";
import type { Health } from "./lib/types";
import Playground from "./views/Playground";
import Ingest from "./views/Ingest";
import Explorer from "./views/Explorer";
import Explainer from "./views/Explainer";
import Topology from "./views/Topology";
import DbTopology from "./views/DbTopology";

type Tab = "playground" | "ingest" | "explorer" | "topology" | "db-topology" | "explainer";

const TABS: Array<{ key: Tab; label: string }> = [
  { key: "playground", label: "问答链路" },
  { key: "ingest", label: "建图" },
  { key: "explorer", label: "图谱" },
  { key: "topology", label: "拓扑" },
  { key: "db-topology", label: "数据库拓扑" },
  { key: "explainer", label: "讲解" },
];

const TAB_KEYS: Tab[] = ["playground", "ingest", "explorer", "topology", "db-topology", "explainer"];

/** 从 URL hash 读取当前页签，便于分享深链（#explorer / #explainer）。 */
function readTabFromHash(): Tab {
  const raw = window.location.hash.replace(/^#\/?/, "").split("?")[0] as Tab;
  return TAB_KEYS.includes(raw) ? raw : "playground";
}

export default function App() {
  const [tab, setTab] = useState<Tab>(readTabFromHash);
  const [health, setHealth] = useState<Health | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const refreshHealth = useCallback(async () => {
    try {
      setHealth(await getHealth());
    } catch {
      setHealth(null);
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
    const timer = setInterval(() => void refreshHealth(), 30_000);
    const onHash = () => setTab(readTabFromHash());
    window.addEventListener("hashchange", onHash);
    return () => {
      clearInterval(timer);
      window.removeEventListener("hashchange", onHash);
    };
  }, [refreshHealth]);

  const handleSeed = async () => {
    setToast("正在导入样例文档，建图约需 30~90 秒…");
    try {
      await seedDocs();
      setToast("样例导入完成，可以去「问答链路」提问了");
      await refreshHealth();
    } catch (e) {
      setToast(`导入失败：${(e as Error).message}`);
    } finally {
      setTimeout(() => setToast(null), 6000);
    }
  };

  const svc = health?.services;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">G</div>
          <div>
            Graph RAG Lab
            <small>Neo4j · pgvector · LangGraph</small>
          </div>
        </div>

        <nav className="tabs">
          {TABS.map((t) => (
            <button
              key={t.key}
              className={`tab ${tab === t.key ? "active" : ""}`}
              onClick={() => {
                setTab(t.key);
                window.location.hash = `#${t.key}`;
              }}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="status-strip">
          <span className="pill">
            <i className={`dot ${svc?.postgres ? "ok" : "bad"}`} />
            pgvector
          </span>
          <span className="pill">
            <i className={`dot ${svc?.neo4j ? "ok" : "bad"}`} />
            neo4j
          </span>
          <span className="pill">
            <i className={`dot ${svc?.redis ? "ok" : "idle"}`} />
            redis
          </span>
          {health && <span className="pill">{health.config.llmModel}</span>}
          {health?.counts && (
            <span className="pill">
              {health.counts.entities} 实体 / {health.counts.relations} 关系
            </span>
          )}
          <a className="btn sm ghost" href="/docs" target="_blank" rel="noopener noreferrer">
            原文库 ↗
          </a>
          <button className="btn sm ghost" onClick={() => void handleSeed()}>
            导入样例
          </button>
        </div>
      </header>

      <main className="main">
        {!health && (
          <div className="alert" style={{ marginBottom: 14 }}>
            后端未连通：确认 `npm run dev:server` 已启动，且 8000 端口可用。
          </div>
        )}
        {toast && (
          <div
            className="card"
            style={{ marginBottom: 14, borderColor: "var(--accent-dim)", color: "var(--accent)" }}
          >
            {toast}
          </div>
        )}

        {tab === "playground" && <Playground onNeedSeed={() => void handleSeed()} />}
        {tab === "ingest" && <Ingest />}
        {tab === "explorer" && <Explorer />}
        {tab === "topology" && <Topology />}
        {tab === "db-topology" && <DbTopology />}
        {tab === "explainer" && <Explainer />}
      </main>
    </div>
  );
}