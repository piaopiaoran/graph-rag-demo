import { Router } from "express";
import { q, q1, T } from "../db/pg";

/**
 * 原文库直出页面：不走 React SPA、不走弹窗。
 *  GET /docs      目录首页（文件夹式列表）
 *  GET /docs/:id  单篇正文阅读页
 * 文本全部经过 HTML 转义，避免正文里的标签 / 符号破坏页面。
 */
export const docPages = Router();

const esc = (s: string | null | undefined): string =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const CSS = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
    background: #f5f7fa; color: #1c2733; line-height: 1.7; }
  .wrap { max-width: 920px; margin: 0 auto; padding: 28px 22px 60px; }
  header.top { display: flex; align-items: baseline; gap: 12px; margin-bottom: 22px; }
  header.top h1 { font-size: 20px; margin: 0; }
  header.top .sub { color: #64748b; font-size: 13px; }
  a { color: #0e9f7a; }
  .doc { display: block; background: #fff; border: 1px solid #e6ecf2; border-radius: 14px;
    padding: 16px 18px; margin-bottom: 12px; text-decoration: none; color: inherit;
    transition: border-color .15s, box-shadow .15s; }
  .doc:hover { border-color: #7dd3fc; box-shadow: 0 4px 16px rgba(20,60,90,.08); }
  .doc .t { font-size: 15.5px; font-weight: 700; margin-bottom: 4px; }
  .doc .meta { font-size: 12.5px; color: #64748b; }
  .doc .id { font-family: ui-monospace, Menlo, monospace; font-size: 11px; color: #94a3b8; margin-top: 4px; }
  .chip { display: inline-block; font-size: 12px; color: #475569; background: #f1f5f9;
    border-radius: 8px; padding: 2px 9px; margin-right: 6px; }
  .article { background: #fff; border: 1px solid #e6ecf2; border-radius: 16px; padding: 26px 28px; }
  .article h2 { margin: 0 0 6px; font-size: 19px; }
  .content { white-space: pre-wrap; font-size: 14.5px; margin: 18px 0; }
  .chunks { margin-top: 22px; border-top: 1px dashed #e2e8f0; padding-top: 16px; }
  .chunks h3 { font-size: 13px; color: #64748b; margin: 0 0 10px; }
  .chunk { border: 1px solid #eef2f6; border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; }
  .chunk .ord { font-family: ui-monospace, monospace; font-size: 11px; color: #94a3b8; }
  .chunk .ct { font-size: 13px; color: #334155; margin-top: 2px; }
  .back { font-size: 13px; text-decoration: none; }
  .empty { color: #64748b; background: #fff; border: 1px dashed #cbd5e1; border-radius: 14px; padding: 30px; text-align: center; }
`;

function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(title)} · 原文库</title>
  <style>${CSS}</style>
</head>
<body>
  <div class="wrap">${body}</div>
</body>
</html>`;
}

interface DocRow {
  id: string;
  title: string;
  source: string | null;
  char_count: number;
  chunk_count: number;
  entity_count: number;
  relation_count: number;
  created_at: string;
}

interface DocChunk {
  id: string;
  ord: number;
  content: string;
  char_count: number;
}

/* 目录首页：文件夹式列出全部原文 */
docPages.get("/", async (_req, res, next) => {
  try {
    const rows = await q<DocRow>(
      `SELECT id, title, source, char_count, chunk_count, entity_count, relation_count, created_at
         FROM ${T("documents")}
        ORDER BY created_at DESC`
    );

    const items = rows
      .map(
        (d) => `
        <a class="doc" href="/docs/${esc(d.id)}">
          <div class="t">${esc(d.title)}</div>
          <div class="meta">
            <span class="chip">${d.char_count} 字</span>
            <span class="chip">${d.chunk_count} 块</span>
            <span class="chip">${d.entity_count} 实体 / ${d.relation_count} 关系</span>
            ${d.source ? `<span class="chip">${esc(d.source)}</span>` : ""}
          </div>
          <div class="id">${esc(d.id)}</div>
        </a>`
      )
      .join("");

    const body = `
      <header class="top">
        <h1>原文库</h1>
        <span class="sub">${rows.length} 篇文档 · 点击进入查看正文与分块</span>
      </header>
      ${rows.length === 0 ? `<div class="empty">还没有文档，先在实验台导入样例或粘贴一段文本。</div>` : items}
      <p style="margin-top:22px"><a class="back" href="/">← 返回实验台</a></p>`;

    res.type("html").send(layout("原文库", body));
  } catch (e) {
    next(e);
  }
});

/* 单篇正文阅读页 */
docPages.get("/:id", async (req, res, next) => {
  try {
    const doc = await q1<DocRow & { content: string }>(
      `SELECT id, title, source, content, char_count, chunk_count, entity_count, relation_count, created_at
         FROM ${T("documents")}
        WHERE id = $1`,
      [req.params.id]
    );

    if (!doc) {
      res.status(404).type("html").send(
        layout("未找到", `<div class="empty">文档不存在或已删除。<p><a href="/docs">← 返回原文库</a></p></div>`)
      );
      return;
    }

    const chunks = await q<DocChunk>(
      `SELECT id, ord, content, char_count FROM ${T("chunks")} WHERE doc_id = $1 ORDER BY ord`,
      [req.params.id]
    );

    const chunkHtml = chunks
      .map(
        (c) => `
        <div class="chunk">
          <div class="ord">#${c.ord} · ${c.char_count} 字</div>
          <div class="ct">${esc(c.content)}</div>
        </div>`
      )
      .join("");

    const body = `
      <p><a class="back" href="/docs">← 原文库</a></p>
      <div class="article">
        <h2>${esc(doc.title)}</h2>
        <div style="margin-top:6px">
          <span class="chip mono">${esc(doc.id)}</span>
          <span class="chip">${doc.char_count} 字</span>
          <span class="chip">${doc.chunk_count} 块</span>
          <span class="chip">${doc.entity_count} 实体 / ${doc.relation_count} 关系</span>
          ${doc.source ? `<span class="chip">${esc(doc.source)}</span>` : ""}
        </div>
        <div class="content">${esc(doc.content)}</div>
        <div class="chunks">
          <h3>分块（${chunks.length}）</h3>
          ${chunkHtml || `<div class="empty">暂无分块</div>`}
        </div>
      </div>`;

    res.type("html").send(layout(doc.title, body));
  } catch (e) {
    next(e);
  }
});
