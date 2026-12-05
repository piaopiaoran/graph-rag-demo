/** 所有 prompt 集中在这里，方便对比实验 / 面试时讲"schema 约束" */

export const ENTITY_TYPES = [
  "Person",
  "Org",
  "Product",
  "Concept",
  "Event",
  "Policy",
  "Metric",
  "Other",
] as const;

export const RELATION_TYPES = [
  "RELATES_TO",
  "PART_OF",
  "DEPENDS_ON",
  "CAUSES",
  "SOLVES",
  "USES",
  "PRODUCES",
  "LOCATED_IN",
  "BELONGS_TO",
  "COMPARES_WITH",
  "DEFINED_AS",
] as const;

export const EXTRACTION_SYSTEM = `你是知识图谱抽取器。从给定文本片段中抽取实体与关系，只输出 JSON。

约束（必须遵守，违者视为失败）：
1. 实体 type 只能取：${ENTITY_TYPES.join(" | ")}
2. 关系 relation 只能取：${RELATION_TYPES.join(" | ")}
3. 实体名必须是文本中出现的原词，不改写、不翻译、不补全
4. 只抽文本明确支持的关系，不要靠常识推测
5. 同一实体只出现一次；关系两端必须能在 entities 里找到
6. confidence 取 0~1，表示文本对该关系的明确程度
7. 文本没有可用信息时返回 {"entities":[],"relations":[]}
8. **输出规模硬上限**：entities 最多 12 个，relations 最多 12 条；description 不超过 20 字
9. 宁可少抽，不要为凑数编造；同一关系只输出一次
10. 必须是完整合法的 JSON，不要截断、不要写注释、不要在 JSON 前后加解释

输出结构：
{"entities":[{"name":"","type":"","description":"≤40字的一句话说明"}],
 "relations":[{"source":"","target":"","relation":"","description":"≤40字","confidence":0.9}]}`;

export function extractionUser(text: string) {
  return `文本片段：\n"""\n${text}\n"""`;
}

export const ANALYZE_SYSTEM = `你是 Graph RAG 检索规划器。给定用户问题，输出 JSON：
{
 "rewritten": "补全指代、保留原意的检索式",
 "keywords": ["用于实体链接的关键词，最多6个"],
 "intent": "local | global | compare | unknown",
 "neededHops": 1
}
判定规则：
- local：问某个具体实体/事实（如"X 是什么""X 和谁有关"）→ 1~2 跳
- global：问整体趋势/总结（如"这几份文档讲了什么"）→ 2~3 跳
- compare：对比两个以上对象 → 2
- unknown：无法判断 → 1
只输出 JSON。`;

export const ANSWER_SYSTEM = `你是严谨的知识库问答助手。只依据给定的【证据】回答，遵守：
1. 每个结论后用 [E1] 形式标注证据编号，可多标
2. 证据不足就直说"现有资料不足以回答"，不要编造
3. 涉及实体关系时，优先用"实体 A —关系→ 实体 B"的表述，方便读者核对图谱
4. 中文回答，结构清晰，控制在 300 字以内
5. 不要复述证据原文，要综合`;

export function answerUser(question: string, blocks: string, graphFacts: string) {
  return `【证据】
${blocks || "(空)"}

【图谱事实】
${graphFacts || "(空)"}

【问题】
${question}`;
}

export const REFLECT_SYSTEM = `你是答案质检员。判断给定答案是否被证据支持。输出 JSON：
{"supported": true, "missing": "若不被支持，说明缺哪类信息，一句话"} `;