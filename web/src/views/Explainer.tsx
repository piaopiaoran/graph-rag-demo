import { useState } from "react";

interface QAItem {
  q: string;
  a: string;
}

const QA: QAItem[] = [
  {
    q: "为什么已经有向量检索了，还要知识图谱？",
    a: "向量检索解决的是「语义相似」，它把文档压成一个稠密向量，丢掉了实体和关系结构。遇到多跳问题（A 的政策和 C 的时效有什么关系）时，向量只能召回两段互不相干的文本，模型要靠猜。图谱把关系显式存下来，多跳变成一次图遍历，答案有明确的结构依据。反过来说，图谱抽不出来的东西向量还能兜住，所以生产上两路都要。",
  },
  {
    q: "实体对齐具体怎么做？为什么说它最容易翻车？",
    a: "同一实体在不同文档里会写成不同形式：星海科技 / 星海科技股份有限公司 / 星海。不归一化，图谱会被切成一堆孤立小节点，多跳直接断链。本项目做三级：先 NFKC 归一化 + 去公司后缀 + 小写得到 canonical；canonical 命中就直接复用；不命中再用 bge-m3 算向量，同类型且相似度 ≥ 0.92 就合并，并往别名表写一条记录（可审计、可回滚）。最后才是新建，节点 id 由 canonical 的 sha1 派生，保证重复建图幂等。",
  },
  {
    q: "抽取出来的三元组有错误，线上怎么兜？",
    a: "三层：一是 schema 约束，实体类型和关系类型都给白名单，模型越界的内容在入库前就被丢掉（见 rag/extractor.ts 的 sanitize）；二是出处绑定，每条关系都带 docId，出问题能按文档定位；三是可回滚，Postgres 是事实表、Neo4j 是读模型，删掉文档后重跑对齐即可重建子图。人工侧再配合抽检和置信度阈值。",
  },
  {
    q: "RRF 是什么，为什么不直接加权求和？",
    a: "RRF（Reciprocal Rank Fusion）用排名而不是分数做融合：score = Σ 1/(k + rank)，k 常取 60。原因是图检索给的是启发式分（跳数衰减），向量检索给的是余弦相似度，两者量纲完全不同，直接加权要先做归一化，而归一化系数很敏感。RRF 只依赖名次，天然免疫量纲问题，也几乎不用调参。缺点是完全丢弃了分数信息。",
  },
  {
    q: "既然 RRF 已经排序了，为什么还要 cross-encoder？",
    a: "RRF 只是排名融合，它不知道问题和文档之间的语义细节；双塔向量对长文本的细粒度匹配也偏弱。cross-encoder 把 query 和文档拼在一起过一遍模型，逐对打分，精度更高。代价是延迟和成本随候选数线性增长，所以只对 top-12 之类的小集合做精排，且必须有降级路径（本项目降级为 2-gram 覆盖率 + 归一化 RRF 的启发式），否则外部 API 一挂整条链路就废了。",
  },
  {
    q: "建图和问答为什么都是 LangGraph？",
    a: "两条管线本质都是「有状态的步骤编排」，用同一套抽象，链路可视化和排错方式可以复用。问答那条更能体现 LangGraph 的价值：analyze 之后 linkEntities 和 vectorRecall 是真正的并行分支，所以 trace 必须用 concat reducer（并行节点会同时写同一个 key）；fuse 之后有一条条件边，召回不足就跳到 widen 放大 topK 和跳数再回来，形成受控循环。手写这套调度也能做，但状态合并、条件边、循环上限都要自己管。",
  },
  {
    q: "为什么 Neo4j 和 Postgres 都存一份？不怕不一致吗？",
    a: "这是典型的 CQRS 取舍：Postgres 是事实表（文档、分块、实体、关系、别名、运行记录），负责事务、统计和审计；Neo4j 是读模型，只保留图查询需要的最小属性，负责多跳遍历。写入顺序固定为先 PG 后 Neo4j，两边都用 MERGE + 派生 id，保证重跑幂等；万一不一致，可以用 reconcile 按 PG 全量重建图。代价是存储翻倍、写入变慢，换来的是各取所长。",
  },
  {
    q: "chunk 怎么切？为什么不用固定长度硬切？",
    a: "先按空行切段落，段落仍超长再按句子切，然后贪心堆到约 480 字，块间保留 80 字重叠。固定长度硬切会把实体名和关系句拦腰截断，抽取质量直接崩，而且重叠窗口里的实体还会重复计数。段落优先的好处是语义边界干净，实体和它的关系通常落在同一块里。",
  },
  {
    q: "上下文预算怎么控制？",
    a: "精排后按 token 估算（中文按字、英文按 4 字符）累加，超过 AGENT_GLOBAL_TOKEN_BUDGET 就截断，不再往里塞。同时给生成模型限定 300 字答案、要求带 [E1] 引用。没有预算控制的话，长文档会把 max_tokens 吃光，答案被截断，看起来像模型抽风。",
  },
  {
    q: "怎么证明 Graph RAG 比纯向量好？",
    a: "固定问题集 + 三组配置对照：纯向量、Graph RAG（RRF 不精排）、Graph RAG + rerank。指标看四类：命中率（目标 chunk 是否进 top-k）、忠实度（答案是否被证据支持）、多跳正确率、端到端 P95 延迟。本项目把每次运行的 trace 和召回明细都落库（graph_rag_demo_runs / graph_rag_demo_retrieval_logs），可以直接做对照回放，而不是只凭主观感觉。",
  },
  {
    q: "建图成本有多高，怎么控？",
    a: "主要成本是 LLM 抽取：每块一次调用。控制手段有四个——建图放离线批处理，线上只查不算；抽取并发受 AGENT_MAX_PARALLEL 限制，避免把配额打满；块大小别太小（块越多调用越多）；增量建图以文档为粒度，改一篇只重建那一篇的子图，不做全量重跑。样例里 3 篇文档约 8 个块，成本可以忽略；真实 10 万字文档大概几十块，几分钟量级。",
  },
  {
    q: "如果问的问题图谱里根本没有实体命中呢？",
    a: "走兜底：linkEntities 返回空时 graphExpand 直接跳过并写一条 skip trace，检索完全由向量通道支撑，RRF 只会拿到单通道结果，链路照样跑通。这也是为什么两路要并行而不是串行——图检索失败不应该拖垮整个问答。",
  },
];

const ARCH = `┌──────────────────────── 前端 React (Vite) ────────────────────────┐
│  Playground 链路回放 │ 建图 Ingest │ 图谱 Explorer │ 讲解 Explainer │
└───────────────┬───────────────────────────────────────────────────┘
                │  SSE /api/query/stream  +  REST
┌───────────────▼───────────── Node.js (Express + TS) ──────────────┐
│  LangGraph: analyze → linkEntities ∥ vectorRecall → graphExpand    │
│             → fuse(RRF) → [条件] widen → rerank → generate         │
└──────┬───────────────────────┬───────────────────────┬────────────┘
       │                       │                       │
┌──────▼──────┐        ┌───────▼───────┐       ┌───────▼────────┐
│ Neo4j 5.x   │        │ Postgres      │       │ Redis          │
│ 读模型       │        │ + pgvector    │       │ 限流计数        │
│ Entity/REL  │        │ 事实表 + 向量   │       │ 固定窗口 60/min │
│ Chunk/Doc   │        │ 18 张视图/表    │       │                │
└─────────────┘        └───────┬───────┘       └────────────────┘
                               │
                     ┌─────────▼──────────┐
                     │ bge-m3 (1024d)     │
                     │ bge-reranker-v2-m3 │
                     │ DeepSeek (抽取/生成) │
                     └────────────────────┘`;

const LAYOUT = `graph_rag_demo/
├─ server/src/
│  ├─ index.ts              启动：schema → neo4j → redis → listen
│  ├─ config.ts             所有 env 收敛在这里（含 LangSmith 回写）
│  ├─ db/schema.sql         graph_rag_demo_* 七张表 + pgvector
│  ├─ db/{pg,neo4j,redis}.ts 三个存储的连接与批量写
│  ├─ llm/client.ts         chat / embed / rerank（含降级）
│  ├─ rag/chunker.ts        段落优先的切块
│  ├─ rag/extractor.ts      三元组抽取 + schema 白名单清洗
│  ├─ rag/aligner.ts        三级实体对齐（canonical → 向量 → 新建）
│  ├─ rag/retriever.ts      实体链接 + k 跳子图扩展
│  ├─ rag/rerank.ts         cross-encoder 精排 + 启发式降级
│  ├─ graph/ingestGraph.ts  建图管线（8 节点）
│  └─ graph/queryGraph.ts   问答管线（并行 + 条件边）
└─ web/src/
   ├─ views/Playground.tsx  SSE 逐节点点亮的问答台
   ├─ views/Ingest.tsx      文本 → 图谱
   ├─ views/Explorer.tsx    零依赖力导向图画布
   └─ views/Explainer.tsx   这一页`;

function QAItemView({ item, index }: { item: QAItem; index: number }) {
  const [open, setOpen] = useState(index < 2);
  return (
    <div className="qa">
      <button className="qa-head" onClick={() => setOpen((v) => !v)}>
        <span className="qa-num">{String(index + 1).padStart(2, "0")}</span>
        <span style={{ flex: 1 }}>{item.q}</span>
        <span className="muted mono">{open ? "−" : "+"}</span>
      </button>
      {open && <div className="qa-body">{item.a}</div>}
    </div>
  );
}

export default function Explainer() {
  return (
    <div className="grid-2">
      <div className="stack">
        <div className="card prose">
          <h2 style={{ marginTop: 0 }}>这套东西在地图上长什么样</h2>
          <p>
            Graph RAG 不是「RAG 加个图数据库」，它是两条检索通道并存：一条沿关系走，一条沿语义走，最后融合。
            理解了这一点，架构里每个模块的存在理由都能推出来。
          </p>
          <pre
            className="mono"
            style={{
              background: "#0b1118",
              border: "1px solid var(--line-soft)",
              borderRadius: 10,
              padding: 14,
              overflow: "auto",
              fontSize: 11,
              lineHeight: 1.55,
              color: "#9fb3c8",
            }}
          >
            {ARCH}
          </pre>

          <h2>问答链路的六个阶段</h2>
          <ol>
            <li>
              <strong>问题分析</strong>：改写指代、抽实体词、给意图和跳数。这一步决定后面开几跳、要不要走图。
            </li>
            <li>
              <strong>双通道召回（并行）</strong>：实体链接走关键词精确命中 + 实体向量近邻；向量召回走 pgvector
              余弦检索。两条分支同时开跑，写同一个 trace key，所以要用 concat reducer。
            </li>
            <li>
              <strong>子图扩展</strong>：从命中实体出发 k 跳，取回关系路径和出处 chunk。路径本身也是一条证据。
            </li>
            <li>
              <strong>RRF 融合</strong>：只按名次合并，避开余弦分和启发式分的量纲问题。
            </li>
            <li>
              <strong>条件兜底</strong>：融合后候选太少就跳 widen，放大 topK 和跳数再来一轮，再回到融合。
            </li>
            <li>
              <strong>精排 + 生成</strong>：cross-encoder 逐对打分，按 token 预算截断上下文，要求模型带证据编号输出。
            </li>
          </ol>

          <h2>三个容易被追问的取舍</h2>
          <ul>
            <li>
              <strong>双写而非单存储</strong>：PG 管事务和审计，Neo4j 管遍历。用派生 id + MERGE 保证幂等，
              用 PG 全量重建图兜不一致。
            </li>
            <li>
              <strong>schema 白名单而非自由抽取</strong>：模型自由发挥必然产生几十种同义关系类型，
              图谱最后不可查询。白名单 + 同义词映射（IS_A → DEFINED_AS）能把脏类型压住。
            </li>
            <li>
              <strong>一切外部依赖都要有降级</strong>：rerank 挂了走启发式，Redis 挂了走进程内计数，
              图谱没命中就退化成纯向量。demo 能不能跑通，取决于最弱的那一环。
            </li>
          </ul>

          <h2>代码地图</h2>
          <pre
            className="mono"
            style={{
              background: "#0b1118",
              border: "1px solid var(--line-soft)",
              borderRadius: 10,
              padding: 14,
              overflow: "auto",
              fontSize: 11,
              lineHeight: 1.6,
              color: "#9fb3c8",
            }}
          >
            {LAYOUT}
          </pre>
        </div>
      </div>

      <div className="stack">
        <div className="card">
          <div className="card-head">
            <span className="card-title">面试问答</span>
            <span className="card-sub">{QA.length} 个高频追问，点开看答法</span>
          </div>
          {QA.map((item, i) => (
            <QAItemView key={item.q} item={item} index={i} />
          ))}
        </div>

        <div className="card">
          <div className="card-head">
            <span className="card-title">一句话版本</span>
            <span className="card-sub">适合开场 30 秒自我项目介绍</span>
          </div>
          <div className="hint" style={{ lineHeight: 1.9 }}>
            我做过一个 Graph RAG 的检索服务：文档先切块入 pgvector，同时用大模型抽三元组、做实体对齐后写进 Neo4j；
            查询时图检索和向量检索并行跑，用 RRF 融合、cross-encoder 精排，最后由 LangGraph 编排，整条链路的状态和耗时都能可视化回放。
            我重点处理的是实体对齐、双写一致性和外部 API 降级这三件事。
          </div>
        </div>
      </div>
    </div>
  );
}