-- ============================================================
-- graph_rag_demo 关系库 schema
-- 约定：表名统一前缀 graph_rag_demo_；主键 text，与 Neo4j 节点 id 同源
-- 幂等：全部 IF NOT EXISTS，可重复执行
-- ============================================================

CREATE EXTENSION IF NOT EXISTS vector;

-- ---------- 文档 ----------
CREATE TABLE IF NOT EXISTS graph_rag_demo_documents (
    id             text PRIMARY KEY,
    title          text NOT NULL,
    source         text,
    content        text NOT NULL,
    char_count     integer NOT NULL DEFAULT 0,
    chunk_count    integer NOT NULL DEFAULT 0,
    entity_count   integer NOT NULL DEFAULT 0,
    relation_count integer NOT NULL DEFAULT 0,
    status         text NOT NULL DEFAULT 'pending',   -- pending | running | done | failed
    error          text,
    meta           jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);

-- ---------- 分块（带向量）----------
CREATE TABLE IF NOT EXISTS graph_rag_demo_chunks (
    id         text PRIMARY KEY,
    doc_id     text NOT NULL REFERENCES graph_rag_demo_documents(id) ON DELETE CASCADE,
    ord        integer NOT NULL,
    content    text NOT NULL,
    char_count integer NOT NULL DEFAULT 0,
    embedding  vector(1024),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS graph_rag_demo_chunks_doc_idx
    ON graph_rag_demo_chunks (doc_id, ord);

-- ---------- 实体（Neo4j 节点的镜像，负责向量召回 + 实体对齐）----------
CREATE TABLE IF NOT EXISTS graph_rag_demo_entities (
    id          text PRIMARY KEY,
    name        text NOT NULL,
    canonical   text NOT NULL,          -- 归一化唯一名，跨文档去重靠它
    type        text NOT NULL,
    description text NOT NULL DEFAULT '',
    embedding   vector(1024),
    mentions    integer NOT NULL DEFAULT 1,
    doc_ids     text[] NOT NULL DEFAULT '{}',
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS graph_rag_demo_entities_canonical_uidx
    ON graph_rag_demo_entities (canonical);

-- ---------- 别名（对齐产出，可审计）----------
CREATE TABLE IF NOT EXISTS graph_rag_demo_entity_aliases (
    alias      text PRIMARY KEY,
    entity_id  text NOT NULL REFERENCES graph_rag_demo_entities(id) ON DELETE CASCADE,
    sim        real NOT NULL DEFAULT 1.0,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- 关系（带出处）----------
CREATE TABLE IF NOT EXISTS graph_rag_demo_relations (
    id          text PRIMARY KEY,
    src_id      text NOT NULL,
    dst_id      text NOT NULL,
    rel_type    text NOT NULL,
    description text NOT NULL DEFAULT '',
    weight      real NOT NULL DEFAULT 1.0,
    doc_id      text,
    chunk_id    text,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS graph_rag_demo_relations_src_idx ON graph_rag_demo_relations (src_id);
CREATE INDEX IF NOT EXISTS graph_rag_demo_relations_dst_idx ON graph_rag_demo_relations (dst_id);

-- ---------- 一次问答/建图的完整链路（面试演示：回放 trace）----------
CREATE TABLE IF NOT EXISTS graph_rag_demo_runs (
    id                text PRIMARY KEY,
    kind              text NOT NULL,          -- query | ingest
    status            text NOT NULL DEFAULT 'done',
    question          text,
    answer            text,
    latency_ms        integer NOT NULL DEFAULT 0,
    prompt_tokens     integer NOT NULL DEFAULT 0,
    completion_tokens integer NOT NULL DEFAULT 0,
    trace             jsonb NOT NULL DEFAULT '[]'::jsonb,
    result            jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS graph_rag_demo_runs_created_idx
    ON graph_rag_demo_runs (created_at DESC);

-- ---------- 召回明细（讲 RRF / rerank 用）----------
CREATE TABLE IF NOT EXISTS graph_rag_demo_retrieval_logs (
    id      text PRIMARY KEY,
    run_id  text NOT NULL REFERENCES graph_rag_demo_runs(id) ON DELETE CASCADE,
    channel text NOT NULL,             -- vector | graph | fused | rerank
    ref_id  text NOT NULL,
    rank    integer NOT NULL DEFAULT 0,
    score   real NOT NULL DEFAULT 0,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS graph_rag_demo_retrieval_logs_run_idx
    ON graph_rag_demo_retrieval_logs (run_id, channel);

-- ---------- ANN 索引：数据量 > 10w 再开 ----------
-- CREATE INDEX graph_rag_demo_chunks_emb_idx
--     ON graph_rag_demo_chunks USING hnsw (embedding vector_cosine_ops);
-- CREATE INDEX graph_rag_demo_entities_emb_idx
--     ON graph_rag_demo_entities USING hnsw (embedding vector_cosine_ops);