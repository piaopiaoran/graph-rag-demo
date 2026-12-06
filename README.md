# graph_rag_demo

Graph RAG 的最小可运行工程：**Neo4j + pgvector + LangGraph（全栈 Node.js / TypeScript）**，带一个面向面试学习者的可视化前端。

不是「跑通一个 demo」，而是把每一步做成可解释、可回放、可降级的：**链路时序、召回明细、实体对齐结果、子图命中** 全部在界面上可见，每条证据都能点开原文。

---

## 1. 架构

```
┌──────────────────────── 前端 React + Vite ────────────────────────┐
│  问答链路(SSE) │ 建图 │ 图谱 Explorer │ 系统拓扑 │ 讲解/面试问答  │
└───────────────┬───────────────────────────────────────────────────┘
                │  SSE /api/query/stream  +  REST
┌───────────────▼───────────── Node.js (Express + TS) ──────────────┐
│  问答: analyze → linkEntities ∥ vectorRecall → graphExpand         │
│        → fuse(RRF) → [条件] widen → rerank → generate → persist    │
│  建图: prepare → chunk → embed → 双写 → extract → align → write     │
└──────┬───────────────────────┬───────────────────────┬────────────┘
┌──────▼──────┐        ┌───────▼───────┐       ┌───────▼────────┐
│ Neo4j 5.x   │        │ Postgres      │       │ Redis          │
│ 读模型       │        │ + pgvector    │       │ 限流 60/min     │
│ Entity/REL  │        │ 事实表 + 向量   │       │ 固定窗口        │
└─────────────┘        └───────────────┘       └────────────────┘
```

**为什么 Neo4j 和 Postgres 各存一份**：PG 是事实表（事务、审计、统计），Neo4j 是读模型（多跳遍历）。写入顺序固定 PG → Neo4j，两侧 id 同源派生，靠 `MERGE` 保证重跑幂等。

---

## 2. 快速启动

前置：Node ≥ 20、Postgres 已装 `pgvector` 扩展（本机复用现有实例，不重建）、Redis 可连（可选，挂了自动降级）、Docker（起 Neo4j）。

```bash
cd "/Users/wuyu/Desktop/面试/graph_rag_demo"

# 1) 起 Neo4j（首次拉镜像稍慢）
make neo4j            # bolt://127.0.0.1:7687  neo4j / graphrag123

# 2) 装依赖
make install

# 3) 起服务（后端 8000 + 前端 5173）
make dev
```

打开 http://127.0.0.1:5173 ，点右上角「导入样例」灌 3 篇文档，然后去「问答链路」提问。

单进程模式（交付/演示用）：

```bash
make build && make start   # 只跑 8000，后端直接托管 web/dist
```

五个页签支持 URL 深链，面试演示可以直接丢链接：
`/#playground`（问答链路）、`/#ingest`（建图）、`/#explorer`（图谱）、`/#topology`（系统拓扑）、`/#explainer`（讲解）。

原文回看：答案里的 `[E1]`、证据卡片右上角「原文 ↗」、以及建图页文档库的「原文」按钮，
都会弹出原文弹层并高亮命中的那一块；`/?doc=<docId>#ingest` 可以直接把某篇原文的链接发给别人。

「拓扑」页是自绘的 SVG：五层（客户端 / 接入 / 编排 / 存储 / 外部依赖）13 条连线，
实线同步调用、虚线旁路；存储节点带实时健康点，点任一节点右侧出该组件的技术选型、
代码位置和一条面试追问。Redis 画在接入层，因为它在这个项目里只承担限流计数。

---

## 3. 数据库表（统一 `graph_rag_demo_` 前缀）

| 表 | 作用 |
|---|---|
| `graph_rag_demo_documents` | 原始文档与建图状态 |
| `graph_rag_demo_chunks` | 分块 + `vector(1024)` 向量 |
| `graph_rag_demo_entities` | 实体镜像（canonical 唯一），带向量供实体链接；`doc_ids`/`chunk_ids` 记录出处文档与分块 |
| `graph_rag_demo_entity_aliases` | 对齐产生的别名，可审计 |
| `graph_rag_demo_relations` | 关系事实表；出处为 `source_doc_ids[]`/`source_chunk_ids[]` 并集，附 `evidence_text`、字符偏移、`mentions`、`extractor`、`extracted_at` |
| `graph_rag_demo_runs` | 每次问答/建图的 trace 与 token 统计 |
| `graph_rag_demo_retrieval_logs` | 每通道的召回排名与分数（讲 RRF 用） |

建表是幂等的，服务启动时自动执行 `server/src/db/schema.sql`。Neo4j 侧约束同样在启动时创建：`Entity.canonical`、`Chunk.id`、`Document.id` 唯一。

---

## 4. 关键 API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 三存储连通性 + 行数 + 生效配置 |
| POST | `/api/documents` | 文本 → 图谱，返回 8 节点 trace |
| POST | `/api/query` | 同步问答，返回完整 trace/证据/子图 |
| POST | `/api/query/stream` | **SSE**，逐节点进度 |
| GET | `/api/graph/overview` | 度最高的 N 个节点 + 边 |
| GET | `/api/graph/stats` | Neo4j 与 PG 两侧计数对照 |
| GET | `/api/graph/search?q=` | 实体模糊检索 |
| GET | `/api/documents/:id` | 原文回看：文档正文 + 分块（证据点「原文」用） |
| GET | `/api/runs` | 历史链路（可回放） |
| POST | `/api/seed` | 导入 3 篇互相引用的样例文档 |

---

## 5. 设计上真正值得讲的三点

**实体对齐**（`rag/aligner.ts`）：`canonical` 归一化命中 → 复用；否则同类型向量相似度 ≥ 0.92 → 合并并写别名审计；都不满足才新建，id 由 `sha1(canonical)` 派生，天然幂等。

**融合与精排**（`utils.rrfFuse` / `rag/rerank.ts`）：图检索给启发式分、向量给余弦，量纲不同，所以用只依赖名次的 RRF（k=60）；再用 cross-encoder 对 top-N 逐对精排。rerank API 挂掉自动降级为 2-gram 覆盖率 + 归一化 RRF，链路不中断。

**编排**（`graph/queryGraph.ts`）：`analyze` 之后两条分支真并行，因此 `trace` 必须用 concat reducer；`fuse` 之后有条件边，召回不足就跳 `widen` 放大 topK 与跳数再回来，`widened` 标志保证只循环一次。

---

## 6. 环境变量

全部在根目录 `.env`（已按你给的 key 填好），关键项：

| 变量 | 值 | 备注 |
|---|---|---|
| `LLM_MODEL` | `deepseek-flash` | 若返回 model not found，改成 `deepseek-chat` |
| `EMBEDDING_MODEL` | `BAAI/bge-m3` | 1024 维，与表结构一致 |
| `RERANK_MODEL` | `BAAI/bge-reranker-v2-m3` | 走 `/v1/rerank` |
| `NEO4J_*` | bolt://127.0.0.1:7687 | 密码与 docker-compose 一致 |
| `LANGSMITH_TRACING` | `true` | 启动时回写 `LANGCHAIN_*` 环境变量 |

> 表名前缀在 `config.tablePrefix` 一处定义，SQL 里通过 `T()` 拼接，没有散落硬编码。

---

## 7. 常见问题

- **`vector` 类型不存在** → 目标库没装 pgvector：`CREATE EXTENSION vector;`（需要超级用户，或装 `postgresql-16-pgvector`）。
- **抽取结果为空** → 文本太短或模型不支持 `response_format=json_object`；代码已自动降级为纯文本 + 容错解析，但仍建议正文 ≥ 200 字。
- **Neo4j 连不上** → `docker compose ps` 看容器是否 healthy；首次启动要 20~30 秒。
- **rerank 一直降级** → 硅基流动 key 额度或网络问题，界面会显示「rerank 降级启发式」，不影响主流程。

---

## 8. 已知边界

- 没有鉴权与多租户，限流按 IP 固定窗口（60/min）。
- 没有做 Leiden 社区摘要，全局性问题目前靠向量通道兜。
- 删除文档只清 PG，Neo4j 侧需重建（`deleteDocumentGraph` 已实现，路由暂未串接，避免误删共享实体）。