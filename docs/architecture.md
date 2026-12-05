# 架构与关键决策

```mermaid
flowchart TB
  subgraph WEB["前端 React + Vite"]
    P["Playground<br/>SSE 逐节点回放"]
    I["Ingest<br/>文本 → 图谱"]
    E["Explorer<br/>力导向图"]
    X["Explainer<br/>面试问答"]
  end

  subgraph API["Node.js / Express + TypeScript"]
    R["REST + SSE 路由"]
    RL["限流中间件<br/>Redis 固定窗口"]
    LG1["LangGraph 建图管线<br/>8 节点"]
    LG2["LangGraph 问答管线<br/>并行 + 条件边"]
  end

  subgraph STORE["存储层"]
    PG[("Postgres + pgvector<br/>7 张 graph_rag_demo_* 表")]
    NEO[("Neo4j<br/>Entity / REL / Chunk / Document")]
    RD[("Redis<br/>rate limit")]
  end

  subgraph EXT["外部模型"]
    LLM["DeepSeek<br/>抽取 / 生成"]
    EMB["bge-m3<br/>1024 维"]
    RR["bge-reranker-v2-m3"]
  end

  P --> R
  I --> R
  E --> R
  R --> RL
  R --> LG1
  R --> LG2
  LG1 --> PG
  LG1 --> NEO
  LG1 --> LLM
  LG1 --> EMB
  LG2 --> PG
  LG2 --> NEO
  LG2 --> EMB
  LG2 --> RR
  LG2 --> LLM
  RL --> RD
```

## 问答链路（时序）

```mermaid
sequenceDiagram
  participant U as 浏览器
  participant A as Express
  participant G as LangGraph
  participant N as Neo4j
  participant P as pgvector
  participant M as 模型服务

  U->>A: POST /api/query/stream
  A->>G: stream(values)
  G->>M: analyze（改写 + 实体词 + 跳数）
  G-->>A: event: node analyze
  par 分支 A
    G->>P: 实体向量近邻
    G->>N: 2 跳子图 + MENTIONED_IN
  and 分支 B
    G->>M: embed(question)
    G->>P: chunks 余弦召回
  end
  G-->>A: event: node linkEntities / vectorRecall / graphExpand
  G->>G: fuse（RRF k=60）
  alt 候选不足
    G->>P: widen：topK×2
    G->>N: widen：跳数+1
    G->>G: 回到 fuse（只循环一次）
  end
  G->>M: rerank（失败→启发式降级）
  G->>M: generate（带 [E1] 引用）
  G->>P: 落 run + 召回明细
  A-->>U: event: done（完整 payload）
```

## 建图链路

```mermaid
flowchart LR
  A[prepare<br/>建文档行] --> B[chunk<br/>段落优先切块]
  B --> C[embedChunks<br/>bge-m3]
  C --> D[persistChunks<br/>PG + Neo4j 双写]
  D --> E[extract<br/>三元组 + schema 白名单]
  E --> F[align<br/>三级实体对齐]
  F --> G[writeGraph<br/>MERGE 节点与边]
  G --> H[finalize<br/>更新文档状态]
```

## 五个关键决策

| 决策 | 选择 | 理由 | 代价 |
|---|---|---|---|
| 存储分工 | PG 事实表 + Neo4j 读模型 | 事务/审计 vs 多跳遍历各取所长 | 双写、存储翻倍 |
| 融合算法 | RRF（k=60） | 只依赖名次，免疫量纲差异 | 丢失分数信息 |
| 精排 | cross-encoder + 启发式降级 | 精度高的同时不让外部 API 掐死链路 | 延迟 +300ms |
| 实体对齐 | canonical → 向量 0.92 → 新建 | 幂等、可审计、无需标注 | 阈值需按领域调 |
| 编排 | LangGraph 两条管线 | 并行分支、条件边、状态合并有现成抽象 | 多一层学习成本 |

## 表结构速查

```
graph_rag_demo_documents     id, title, content, status, chunk_count ...
graph_rag_demo_chunks        id, doc_id, ord, content, embedding vector(1024)
graph_rag_demo_entities      id, name, canonical(unique), type, description, embedding
graph_rag_demo_entity_aliases alias(unique), entity_id, sim
graph_rag_demo_relations     id, src_id, dst_id, rel_type, weight, doc_id
graph_rag_demo_runs          id, kind, question, answer, latency_ms, trace jsonb
graph_rag_demo_retrieval_logs run_id, channel, ref_id, rank, score
```