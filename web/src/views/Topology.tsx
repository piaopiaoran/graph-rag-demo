import { useEffect, useMemo, useState } from "react";
import { getHealth } from "../lib/api";
import type { Health } from "../lib/types";

/** 一层的色调：颜色只用来区分职责，不用来表达状态 */
const TONE: Record<string, string> = {
  client: "#6aa8ff",
  api: "#35d3a9",
  graph: "#b28bff",
  store: "#7dd3fc",
  model: "#f0b45a",
};

interface TopoNode {
  id: string;
  label: string;
  sub: string;
  row: number;
  x: number;
  tone: keyof typeof TONE;
  statusKey?: keyof Health["services"];
  detail: {
    role: string;
    tech: string;
    points: string[];
    code?: string;
    quiz?: string;
  };
}

interface TopoEdge {
  from: string;
  to: string;
  label: string;
  dashed?: boolean;
  /** 同一层内的横向直连 */
  sameRow?: boolean;
  /** 常显的主干标签；其余标签只在悬停该节点时出现 */
  primary?: boolean;
  /** 手写标签坐标，避免多条边在中间互相压字 */
  lp?: [number, number];
}

const W = 1040;
const H = 636;
const NODE_W = 178;
const NODE_H = 56;
const ROW_Y = [54, 162, 272, 396, 512];

const NODES: TopoNode[] = [
  {
    id: "web",
    label: "浏览器 · React",
    sub: "5 页签 · SSE 逐节点回放",
    row: 0,
    x: 520,
    tone: "client",
    detail: {
      role: "面试演示前端：把不可见的检索过程变成可看的链路。",
      tech: "React 18 + Vite + TypeScript，构建产物由后端 8000 端口直接托管",
      points: [
        "问答页走 SSE，收到一个 node 事件就点亮一个节点，不用等最终答案",
        "图谱页零依赖力导向画布：构建时同步收敛 220 步 + 自动取景，不引 d3",
        "页签支持 #playground / #ingest / #explorer / #explainer 深链",
      ],
      code: "web/src/views/*.tsx · web/src/components/GraphCanvas.tsx",
      quiz: "为什么要流式？——把 8~10s 的等待拆成可见进度，排障时也直接看哪一步慢。",
    },
  },
  {
    id: "api",
    label: "Express API",
    sub: ":8000 · 限流 60/min · 托管 dist",
    row: 1,
    x: 430,
    tone: "api",
    detail: {
      role: "唯一入口：所有页面和外部调用都打到这一层。",
      tech: "Node.js + Express 5 + TypeScript（CJS 编译），启动序 schema → neo4j → redis → listen",
      points: [
        "限流走 Redis 固定窗口，按 IP 计数；Redis 不可用时降级进程内计数，不让 demo 挂掉",
        "问答接口同时提供 /api/query（一次返回）与 /api/query/stream（SSE）",
        "静态托管 web/dist，单进程就能演示，少一个前端容器",
      ],
      code: "server/src/index.ts · server/src/api/{router,rateLimit}.ts",
      quiz: "为什么限流放网关层而不是存储层？——保护的是整条链路的调用配额，不是某一个库。",
    },
  },
  {
    id: "ingest",
    label: "LangGraph · 建图",
    sub: "8 节点流水线 · 幂等",
    row: 2,
    x: 330,
    tone: "graph",
    detail: {
      role: "把一篇文档变成「PG 事实表 + Neo4j 读模型」的离线流水线。",
      tech: "LangGraph StateGraph：prepare → chunk → embedChunks → persistChunks → extract → align → writeGraph → finalize",
      points: [
        "抽取按 260 字窗口滑（overlap 40），prompt 里硬限 12 实体 / 12 关系，避免长输出被 max_tokens 截断",
        "LLM 返回非法 JSON 时 parseJsonSalvage 回退到上一个 } 再按括号栈补齐，空结果自动重试一次",
        "align 做三级对齐：NFKC 归一 + 去公司后缀小写 → canonical 命中直接复用 → 未命中才用 bge-m3 相似度 ≥ 0.92 合并",
        "writeGraph 用 MERGE + sha1(canonical) 派生 id，重复建图不会产生重复节点",
      ],
      code: "server/src/graph/ingestGraph.ts · server/src/rag/{chunker,extractor,aligner}.ts",
      quiz: "为什么先写 PG 再写 Neo4j？——PG 是事实与审计来源，Neo4j 是可重建的读模型，写挂了能整图重建。",
    },
  },
  {
    id: "query",
    label: "LangGraph · 问答",
    sub: "双通道召回 + RRF + 精排",
    row: 2,
    x: 700,
    tone: "graph",
    detail: {
      role: "在线检索链路：两条通道并行召回，融合后交给精排和生成。",
      tech: "analyze →(并行) linkEntities / vectorRecall → graphExpand → fuse(RRF k=60) → [条件] widen → rerank → generate → persist",
      points: [
        "两个并行分支同时写 trace，所以 state 用 concat reducer，否则后写的会覆盖先写的",
        "fuse 保留原始 channel（vector / graph / path），否则路径证据既进不了图谱事实区，也会被精排挤掉",
        "精排后做结构保底：若没有 path 证据，把候选里 top-2 路径插到最前，score 抬到 ≥ 0.35",
        "widen 只在「融合后候选少于阈值」时触发一次，靠条件边控制，避免无限循环",
      ],
      code: "server/src/graph/queryGraph.ts · server/src/rag/{retriever,rerank}.ts",
      quiz: "RRF 为什么不用加权求和？——两路分数量纲不同（余弦 vs 路径长度），名次融合天然免疫量纲问题。",
    },
  },
  {
    id: "pg",
    label: "PostgreSQL + pgvector",
    sub: "7 张表 · vector(1024)",
    row: 3,
    x: 300,
    tone: "store",
    statusKey: "postgres",
    detail: {
      role: "事实库：文档、分块、实体、关系、别名、运行记录全在这里，可审计可重建。",
      tech: "pgvector/pgvector:pg16，表统一 graph_rag_demo_ 前缀",
      points: [
        "graph_rag_demo_documents / chunks / entities / relations / entity_aliases / runs / retrieval_logs",
        "chunks.embedding 与 entities.embedding 都是 vector(1024)，bge-m3 原生维度，不截断",
        "HNSW 索引故意先不建：数据量小顺序扫描更快，量级上来再开（schema 里留了注释版 DDL）",
        "relations 带 doc_id / chunk_id，每条三元组都能追到出处，这是「引用可点」的基础",
      ],
      code: "server/src/db/schema.sql · server/src/rag/vectorStore.ts",
      quiz: "为什么实体也要存向量？——实体链接（linkEntities）要靠向量近邻匹配问句里的说法。",
    },
  },
  {
    id: "neo4j",
    label: "Neo4j 5.26",
    sub: "读模型 · Entity/REL/Chunk",
    row: 3,
    x: 640,
    tone: "store",
    statusKey: "neo4j",
    detail: {
      role: "读模型：只为「多跳」服务，节点和关系都从 PG 派生。",
      tech: "neo4j:5.26-community + APOC，7474 / 7687",
      points: [
        "建 Entity / REL / Chunk / Document 四类节点，Chunk 与 Document 保留出处链路",
        "全部 MERGE 写入，id 由 sha1(canonical) 派生，重建幂等",
        "图谱扩展按 1~2 跳取路径，路径本身就是一条证据（channel=path）",
        "度数要转 Number：驱动返回的是 Integer {low, high}，前端 Math.sqrt 会变 NaN",
      ],
      code: "server/src/rag/graphStore.ts · server/src/api/router.ts#/graph/overview",
      quiz: "Neo4j 能不能当唯一存储？——能跑，但事务、审计、批量对齐都别扭，所以做成双写读模型。",
    },
  },
  {
    id: "redis",
    label: "Redis 7",
    sub: "限流计数 · 固定窗口",
    row: 1,
    x: 800,
    tone: "store",
    statusKey: "redis",
    detail: {
      role: "只做一件事：限流计数。不做缓存、不做会话，边界清楚好讲。",
      tech: "redis:7-alpine，6379",
      points: [
        "key 按「IP + 分钟窗口」拼，INCR + EXPIRE，固定窗口够 demo 用",
        "连接失败不阻塞启动，自动降级到 Map 计数并打日志",
        "生产该换滑动窗口或令牌桶，固定窗口在窗口边界会放过 2 倍流量",
      ],
      code: "server/src/api/rateLimit.ts",
      quiz: "为什么不用内存计数器就完事？——多实例部署时内存计数= 每个实例各放 60 次，等于没限。",
    },
  },
  {
    id: "llm",
    label: "DeepSeek",
    sub: "deepseek-flash · 抽取/生成",
    row: 4,
    x: 470,
    tone: "model",
    detail: {
      role: "唯一的生成模型，建图抽取和问答生成共用。",
      tech: "OpenAI 兼容协议，temperature 0.2，max_tokens 3072，超时 30s，重试 2 次",
      points: [
        "抽取 prompt 强制「只输出 JSON」+ 数量上限，否则长输出会被 max_tokens 砍断成非法 JSON",
        "生成 prompt 要求带 [E1][E2] 编号引用，前端再把编号映射回证据卡片",
        "温度压到 0.2：图谱抽取要的是稳定复现，不是文采",
      ],
      code: "server/src/llm/client.ts · server/src/prompts.ts",
      quiz: "换模型的代价在哪？——JSON 稳定性、上下文长度、函数调用支持，抽取链路最先崩。",
    },
  },
  {
    id: "embed",
    label: "bge-m3",
    sub: "1024 维 · batch 32",
    row: 4,
    x: 180,
    tone: "model",
    detail: {
      role: "把文本压成向量，检索和对齐都靠它。",
      tech: "siliconflow OpenAI 兼容 /embeddings，BAAI/bge-m3",
      points: [
        "分块与实体分别 embedding，同一模型同一维度，方便跨表比较",
        "批量 32 条一次请求，单条请求延迟高且浪费配额",
        "维度写进 schema（vector(1024)），换模型必须迁移，不能悄悄改",
      ],
      code: "server/src/llm/client.ts#embed · server/src/rag/vectorStore.ts",
      quiz: "bge-m3 强在哪？——多语言、长文本、稠密+稀疏一体，中文语料上比同尺寸模型稳。",
    },
  },
  {
    id: "rerank",
    label: "bge-reranker-v2-m3",
    sub: "cross-encoder · 8s 超时",
    row: 4,
    x: 780,
    tone: "model",
    detail: {
      role: "精排：把召回的二三十条候选压到 5~8 条再喂给模型。",
      tech: "siliconflow /rerank，单次最多 1600 字截断，阈值 0.05",
      points: [
        "cross-encoder 逐对打分，比双塔准但慢，所以只在召回之后用",
        "超时或异常自动降级：2-gram 覆盖率启发式 → 归一化 RRF 名次，链路不断",
        "trace 里会标记 applied / fallback，评测时能区分是模型排的还是启发式排的",
      ],
      code: "server/src/rag/rerank.ts",
      quiz: "有了 RRF 为什么还要精排？——RRF 只解决「两路怎么合」，不判断「这段是否真的回答问题」。",
    },
  },
  {
    id: "langsmith",
    label: "LangSmith",
    sub: "trace · 项目 agent_kefu",
    row: 4,
    x: 945,
    tone: "model",
    detail: {
      role: "可观测性旁路：每次问答/建图的节点耗时和输入输出都留痕。",
      tech: "LANGSMITH_TRACING=true，endpoint api.smith.langchain.com",
      points: [
        "LangGraph 节点天然是 span，不用手写埋点",
        "排「为什么这次 0 实体」时，直接看 extract 节点的原始输出最快",
        "旁路失败不影响主流程，只丢观测数据",
      ],
      code: ".env · server/src/graph/*.ts",
      quiz: "可观测性算不算过度设计？——LLM 链路非确定性太强，没有 trace 就只能靠猜。",
    },
  },
];

const EDGES: TopoEdge[] = [
  { from: "web", to: "api", label: "HTTP / SSE", primary: true, lp: [520, 142] },
  { from: "api", to: "redis", label: "INCR 限流", sameRow: true, primary: true, lp: [615, 186] },
  { from: "api", to: "ingest", label: "POST /documents" },
  { from: "api", to: "query", label: "POST /query(+/stream)" },
  { from: "ingest", to: "pg", label: "chunks · 7 张表", primary: true, lp: [312, 368] },
  { from: "ingest", to: "neo4j", label: "MERGE 读模型" },
  { from: "query", to: "pg", label: "余弦召回 topK" },
  { from: "query", to: "neo4j", label: "k 跳扩展", primary: true, lp: [664, 368] },
  { from: "ingest", to: "embed", label: "批量向量化" },
  { from: "ingest", to: "llm", label: "三元组抽取" },
  { from: "query", to: "llm", label: "生成", primary: true, lp: [486, 480] },
  { from: "query", to: "rerank", label: "topK 精排", primary: true, lp: [754, 434] },
  { from: "query", to: "langsmith", label: "trace 旁路" },
];

const ROW_TITLE = ["客户端", "接入层", "编排层 · LangGraph", "存储层", "外部依赖"];

/** 从节点中心底部到目标节点顶部画一条二次曲线，留出中间的标签空间 */
function edgePath(a: TopoNode, b: TopoNode, sameRow?: boolean) {
  if (sameRow) {
    const y = ROW_Y[a.row] + NODE_H / 2;
    return `M ${a.x + NODE_W / 2} ${y} L ${b.x - NODE_W / 2} ${y}`;
  }
  const x1 = a.x;
  const y1 = ROW_Y[a.row] + NODE_H;
  const x2 = b.x;
  const y2 = ROW_Y[b.row];
  const my = (y1 + y2) / 2;
  return `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
}

/** 曲线上按参数 t 取点：标签贴在源头附近，避免多条边在正中挤成一团 */
function pointAt(a: TopoNode, b: TopoNode, t: number) {
  const x1 = a.x;
  const y1 = ROW_Y[a.row] + NODE_H;
  const x2 = b.x;
  const y2 = ROW_Y[b.row];
  const my = (y1 + y2) / 2;
  const u = 1 - t;
  return {
    x: u * u * u * x1 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x2,
    y: u * u * u * y1 + 3 * u * u * t * my + 3 * u * t * t * my + t * t * t * y2,
  };
}

export default function Topology() {
  const [health, setHealth] = useState<Health | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<string>("");

  const load = async () => {
    try {
      setHealth(await getHealth());
      setCheckedAt(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
    } catch {
      setHealth(null);
    }
  };

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, []);

  const active = hover ?? sel;
  const nodeById = useMemo(() => new Map(NODES.map((n) => [n.id, n])), []);
  const current = sel ? nodeById.get(sel) ?? null : null;

  const isActiveEdge = (e: TopoEdge) => !active || e.from === active || e.to === active;

  const okCount = health ? Object.values(health.services).filter(Boolean).length : 0;

  return (
    <div className="stack">
      <div className="grid-4">
        {[
          ["服务在线", health ? `${okCount}/3` : "—", "pg · neo4j · redis", health ? okCount === 3 : null],
          [
            "文档 / 分块",
            health?.counts ? `${health.counts.documents} / ${health.counts.chunks}` : "—",
            "graph_rag_demo_*",
            null,
          ],
          [
            "实体 / 关系",
            health?.counts ? `${health.counts.entities} / ${health.counts.relations}` : "—",
            "PG 事实表 ↔ Neo4j 读模型",
            null,
          ],
          ["外部模型", "4", `${health?.config.llmModel ?? "LLM"} · bge-m3 · reranker`, null],
        ].map(([label, value, sub, flag]) => (
          <div className="card" key={String(label)}>
            <div className="card-sub">{String(label)}</div>
            <div className="row" style={{ alignItems: "baseline", gap: 8 }}>
              <span style={{ fontSize: 24, fontWeight: 700, letterSpacing: 0.5 }}>{String(value)}</span>
              {flag !== null && (
                <span className="topo-dot" style={{ background: flag ? "var(--accent)" : "var(--danger)" }} />
              )}
            </div>
            <div className="hint mono" style={{ fontSize: 10.5 }}>
              {String(sub)}
            </div>
          </div>
        ))}
      </div>

      <div className="stack">
        <div className="card">
          <div className="card-head">
            <span className="card-title">系统拓扑</span>
            <span className="card-sub">悬停看调用关系 · 点击看实现细节</span>
            <a
              className="btn sm ghost"
              style={{ marginLeft: "auto", alignSelf: "center" }}
              href="/graph-rag-demo-database-topology.html"
              target="_blank"
              rel="noopener noreferrer"
              title="打开完整的数据库表 / 字段 / 溯源拓扑（新窗口）"
            >
              完整数据库表拓扑 ↗
            </a>
          </div>

          <svg className="topo-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Graph RAG 系统拓扑图">
            <defs>
              <linearGradient id="topoBand" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.035" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>
              <marker id="topoArrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5" markerHeight="5" orient="auto">
                <path d="M 0 0 L 8 4 L 0 8 z" fill="rgba(140,170,200,0.75)" />
              </marker>
            </defs>

            {/* 分层背景与标题 */}
            {ROW_Y.map((y, i) => (
              <g key={`band-${i}`}>
                <rect x="16" y={y - 26} width={W - 32} height={NODE_H + 34} rx="12" fill="url(#topoBand)" />
                <text x="30" y={y - 10} className="topo-row-title">
                  {ROW_TITLE[i]}
                </text>
              </g>
            ))}

            {/* 边 */}
            {EDGES.map((e) => {
              const a = nodeById.get(e.from);
              const b = nodeById.get(e.to);
              if (!a || !b) return null;
              const on = isActiveEdge(e);
              const d = edgePath(a, b, e.sameRow);
              const label = e.lp ? { x: e.lp[0], y: e.lp[1] } : pointAt(a, b, 0.34);
              return (
                <g key={`${e.from}-${e.to}`} className="topo-edge" style={{ opacity: on ? 1 : 0.16 }}>
                  <path
                    d={d}
                    stroke="rgba(120,150,180,0.34)"
                    strokeWidth={on ? 1.5 : 1}
                    fill="none"
                    strokeDasharray={e.dashed ? "3 5" : undefined}
                    markerEnd="url(#topoArrow)"
                  />
                  <path
                    d={d}
                    className="topo-edge-flow"
                    stroke={on ? "rgba(53,211,169,0.5)" : "rgba(120,150,180,0.28)"}
                    strokeWidth={1.4}
                    fill="none"
                  />
                  {((active && on) || (!active && e.primary)) && (
                    <text x={label.x} y={label.y} className="topo-edge-label" textAnchor="middle">
                      {e.label}
                    </text>
                  )}
                </g>
              );
            })}

            {/* 节点 */}
            {NODES.map((n) => {
              const y = ROW_Y[n.row];
              const color = TONE[n.tone];
              const selected = sel === n.id;
              const related = active === n.id || EDGES.some((e) => (e.from === active && e.to === n.id) || (e.to === active && e.from === n.id));
              const dim = Boolean(active) && !related;
              const svc = n.statusKey ? health?.services[n.statusKey] : undefined;
              return (
                <g
                  key={n.id}
                  className="topo-node"
                  style={{ opacity: dim ? 0.35 : 1, cursor: "pointer" }}
                  onClick={() => setSel(selected ? null : n.id)}
                  onMouseEnter={() => setHover(n.id)}
                  onMouseLeave={() => setHover(null)}
                >
                  <rect
                    x={n.x - NODE_W / 2}
                    y={y}
                    width={NODE_W}
                    height={NODE_H}
                    rx="10"
                    fill={selected ? "#1b2632" : "#131a23"}
                    stroke={color}
                    strokeOpacity={selected ? 0.9 : 0.42}
                    strokeWidth={selected ? 1.8 : 1}
                  />
                  <rect
                    x={n.x - NODE_W / 2}
                    y={y}
                    width="4"
                    height={NODE_H}
                    rx="2"
                    fill={color}
                    opacity={selected ? 1 : 0.7}
                  />
                  <text x={n.x - NODE_W / 2 + 16} y={y + 23} className="topo-node-title">
                    {n.label}
                  </text>
                  <text x={n.x - NODE_W / 2 + 16} y={y + 41} className="topo-node-sub">
                    {n.sub}
                  </text>
                  {n.statusKey && (
                    <circle
                      cx={n.x + NODE_W / 2 - 12}
                      cy={y + 12}
                      r="3.5"
                      fill={svc ? "var(--accent)" : "var(--danger)"}
                    />
                  )}
                </g>
              );
            })}
          </svg>

          <div className="row" style={{ marginTop: 10, flexWrap: "wrap" }}>
            <button className="btn sm" onClick={() => void load()}>
              刷新状态
            </button>
            <span className="hint mono">last check {checkedAt || "—"}</span>
            <span className="hint">实线 = 同步调用 · 虚线 = 旁路/异步 · Redis 放在接入层，因为它只做限流计数</span>
          </div>
        </div>

        <div className="grid-2">
          <div className="card">
            <div className="card-head">
              <span className="card-title">{current ? current.label : "一次问答怎么穿过这张图"}</span>
              <span className="card-sub">{current ? "点击节点查看实现" : "6 步走完，全程 4~10s"}</span>
            </div>

            {!current && (
              <div className="topo-steps">
                {[
                  ["浏览器", "POST /api/query/stream，建立 SSE 连接，先渲染骨架"],
                  ["Express", "限流放行后进问答图，把 run_id 回给前端"],
                  ["analyze", "改写问句、抽关键词、判断要跳几跳（1 跳还是 2 跳）"],
                  ["并行召回", "实体链接打图谱键 + pgvector 余弦召回打语义，两条通道同时跑"],
                  ["graphExpand → fuse", "按路径扩展 1~2 跳，RRF 只按名次融合，避开量纲"],
                  ["rerank → generate", "cross-encoder 逐条打分，Top 5~8 带 [E1][E2] 编号进 prompt"],
                ].map(([step, text], i) => (
                  <div className="topo-step" key={step}>
                    <span className="topo-step-no">{String(i + 1).padStart(2, "0")}</span>
                    <div>
                      <div className="topo-step-title">{step}</div>
                      <div className="hint">{text}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {current && (
              <div>
                <div className="row" style={{ marginBottom: 8 }}>
                  <span
                    className="chip"
                    style={{ color: TONE[current.tone], borderColor: "currentColor" }}
                  >
                    {current.tone}
                  </span>
                  <strong>{current.label}</strong>
                  {current.statusKey && health && (
                    <span className="chip mono">
                      {health.services[current.statusKey] ? "online" : "down"}
                    </span>
                  )}
                </div>
                <div className="hint" style={{ marginBottom: 10 }}>
                  {current.detail.role}
                </div>
                <div className="topo-kv">
                  <span>技术</span>
                  <p>{current.detail.tech}</p>
                </div>
                <ul className="topo-list">
                  {current.detail.points.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
                {current.detail.code && (
                  <div className="topo-code mono">{current.detail.code}</div>
                )}
                {current.detail.quiz && (
                  <div className="topo-quiz">
                    <span>面试追问</span>
                    {current.detail.quiz}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-head">
              <span className="card-title">关键取舍</span>
              <span className="card-sub">被问「为什么不用 X」时的答法</span>
            </div>
            <table className="tbl">
              <thead>
                <tr>
                  <th>选择</th>
                  <th>替代方案</th>
                  <th>为什么不选</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>PG 事实 + Neo4j 读模型</td>
                  <td>只存 Neo4j</td>
                  <td>审计/事务/批量对齐别扭，图库擅长遍历不擅长台账</td>
                </tr>
                <tr>
                  <td>RRF 名次融合</td>
                  <td>加权求和</td>
                  <td>余弦分与路径分不同量纲，权重永远调不准</td>
                </tr>
                <tr>
                  <td>258 字滑窗抽取</td>
                  <td>整篇一次抽</td>
                  <td>长输出必被 max_tokens 截断，JSON 直接崩</td>
                </tr>
                <tr>
                  <td>限流旁路降级</td>
                  <td>强依赖 Redis</td>
                  <td>demo 场景宁可少限一点，也不能整个服务起不来</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}