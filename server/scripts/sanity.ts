/**
 * 不依赖数据库/网络的逻辑自检：npm --prefix server run sanity
 * 覆盖：切块、归一化、RRF、三元组 schema 清洗、容错 JSON 解析
 */
import { chunkText } from "../src/rag/chunker";
import { sanitize } from "../src/rag/extractor";
import { normalizeName, parseJsonLoose, parseJsonSalvage, rrfFuse } from "../src/utils";

let failed = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) {
    console.log(`  ok   ${name}`);
  } else {
    failed++;
    console.error(`  FAIL ${name}`, extra ?? "");
  }
}

console.log("\n[1] chunker");
const long = Array.from({ length: 24 }, (_, i) => `第${i}段：星海科技的智能客服使用 Neo4j 做多跳检索，退款政策依赖物流时效。`).join("\n\n");
const chunks = chunkText(long, 200, 40);
check("产出多个块", chunks.length > 3, chunks.length);
check("单块不超上限太多", chunks.every((c) => c.charCount <= 240), chunks.map((c) => c.charCount));
check("ord 连续", chunks.every((c, i) => c.ord === i));
check("空文本返回空", chunkText("   ", 200, 40).length === 0);

console.log("\n[2] normalizeName");
check("公司后缀归一", normalizeName("星海科技股份有限公司") === normalizeName("星海科技"));
check("全角/大小写", normalizeName("  Neo4J ") === "neo4j");
check("书名号剥离", normalizeName("《Graph RAG》") === "graph rag");

console.log("\n[3] rrfFuse");
const fused = rrfFuse({ vector: ["a", "b", "c"], graph: ["c", "d", "b"] }, 60);
check("交集 c 排第一", fused[0].id === "c", fused[0]);
check("b 同时命中两路", (fused.find((f) => f.id === "b")?.ranks.graph ?? 0) === 3);
check("分数降序", fused.every((f, i) => i === 0 || fused[i - 1].score >= f.score));

console.log("\n[4] extractor.sanitize");
const dirty = {
  entities: [
    { name: "星海科技", type: "Org", description: "电商 SaaS 公司" },
    { name: "Neo4j", type: "Database", description: "白名单外类型" },
    { name: "星海科技 ", type: "Org", description: "重复实体" },
  ],
  relations: [
    { source: "星海科技", target: "Neo4j", relation: "uses", confidence: 0.9 },
    { source: "星海科技", target: "幽灵节点", relation: "RELATES_TO" },
    { source: "Neo4j", target: "Neo4j", relation: "RELATES_TO" },
  ],
};
const clean = sanitize(dirty as never);
check("实体去重为 2", clean.entities.length === 2, clean.entities.map((e) => e.name));
check("非法类型降为 Other", clean.entities.some((e) => e.name === "Neo4j" && e.type === "Other"));
check("uses 映射为 USES", clean.relations[0]?.relation === "USES", clean.relations);
check("悬空关系被丢弃", clean.relations.length === 1);
check("自环被丢弃", clean.relations.every((r) => r.source !== r.target));

console.log("\n[5] parseJsonLoose");
check(
  "围栏 + 前后废话",
  (parseJsonLoose<{ a: number }>('好的：\n```json\n{"a":1}\n```\n以上').a === 1)
);
check("裸 JSON", (parseJsonLoose<{ b: string }>('{"b":"x"}').b === "x"));

console.log("\n[6] parseJsonSalvage（截断抢救）");
const truncatedTail = '{"entities":[{"name":"A","type":"Org"},{"name":"B","type":"Org","description":"被截断的描';
const s1 = parseJsonSalvage<{ entities: unknown[] }>(truncatedTail);
check("截断在字符串中仍能救回实体", s1.data.entities.length === 1 && s1.salvaged, s1.data);

const truncatedArr = '{"entities":[{"name":"A","type":"Org"}],"relations":[{"source":"A","target":"B","relation":"USES"},{"source":"A","ta';
const s2 = parseJsonSalvage<{ entities: unknown[]; relations: unknown[] }>(truncatedArr);
check(
  "截断在数组元素中保留完整元素",
  s2.data.entities.length === 1 && s2.data.relations.length === 1,
  s2.data
);

check("完整 JSON 不标记 salvaged", parseJsonSalvage<{ a: number }>('{"a":1}').salvaged === false);

console.log(failed === 0 ? "\n全部通过\n" : `\n${failed} 项失败\n`);
process.exit(failed === 0 ? 0 : 1);