const TOPO_URL = "/graph-rag-demo-database-topology.html";

/**
 * 数据库表 / 字段 / 溯源拓扑：内嵌 docs 定稿的静态大页。
 * 静态文件放在 web/public/，构建后由后端静态托管，同源 iframe 直接加载。
 */
export default function DbTopology() {
  return (
    <div className="stack">
      <div className="card">
        <div className="card-head">
          <span className="card-title">数据库表 · 字段 · 溯源拓扑</span>
          <span className="card-sub">7 张表关系、出处字段与溯源落地流水线（内嵌静态页）</span>
          <a
            className="btn sm ghost"
            style={{ marginLeft: "auto", alignSelf: "center" }}
            href={TOPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="在新窗口打开完整拓扑页"
          >
            新窗口打开 ↗
          </a>
        </div>
        <iframe
          className="db-topo-frame"
          src={TOPO_URL}
          title="数据库表字段与溯源拓扑"
        />
      </div>
    </div>
  );
}
