import { chat } from "../src/llm/client";
import { EXTRACTION_SYSTEM, extractionUser } from "../src/prompts";
import { parseJsonSalvage } from "../src/utils";
import { SAMPLE_DOCS } from "../src/api/samples";

(async () => {
  const text = SAMPLE_DOCS[1].text;
  const res = await chat(
    [{ role: "system", content: EXTRACTION_SYSTEM }, { role: "user", content: extractionUser(text) }],
    { json: true, temperature: 0, maxTokens: 4096 }
  );
  console.log("len:", res.text.length, "completionTokens:", res.completionTokens);
  console.log("TAIL>>>", res.text.slice(-300));
  try {
    const { data, salvaged } = parseJsonSalvage<any>(res.text);
    console.log("salvaged:", salvaged, "entities:", data.entities?.length, "relations:", data.relations?.length);
  } catch (e) {
    console.log("SALVAGE FAILED:", (e as Error).message);
  }
})();
