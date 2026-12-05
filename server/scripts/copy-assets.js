// tsc 不会拷贝 .sql，构建时手动带过去
const fs = require("node:fs");
const path = require("node:path");

const pairs = [["src/db/schema.sql", "dist/db/schema.sql"]];

for (const [from, to] of pairs) {
  const src = path.resolve(__dirname, "..", from);
  const dst = path.resolve(__dirname, "..", to);
  if (!fs.existsSync(src)) continue;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  console.log(`copied ${from} -> ${to}`);
}