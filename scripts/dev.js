// 一条命令同时起后端与前端，输出带前缀
const { spawn } = require("node:child_process");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

const procs = [
  { name: "server", color: "\x1b[36m", cmd: "npm", args: ["--prefix", "server", "run", "dev"] },
  { name: "web   ", color: "\x1b[35m", cmd: "npm", args: ["--prefix", "web", "run", "dev"] },
];

const children = procs.map(({ name, color, cmd, args }) => {
  const child = spawn(cmd, args, { cwd: root, shell: process.platform === "win32" });
  const pipe = (stream, isErr) => {
    stream.on("data", (buf) => {
      const text = buf.toString().trimEnd();
      if (!text) return;
      for (const line of text.split("\n")) {
        console.log(`${color}[${name}]\x1b[0m ${line}`);
      }
    });
    stream.on("error", (e) => console.error(`${color}[${name}]\x1b[0m ${e.message}`));
  };
  pipe(child.stdout);
  pipe(child.stderr);
  child.on("exit", (code) => console.log(`${color}[${name}]\x1b[0m exited with ${code}`));
  return child;
});

const shutdown = () => {
  for (const c of children) c.kill("SIGINT");
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);