const ts = () => new Date().toISOString().slice(11, 23);

function fmt(level: string, scope: string, msg: string, extra?: unknown) {
  const tail = extra === undefined ? "" : ` ${typeof extra === "string" ? extra : safe(extra)}`;
  return `${ts()} ${level.padEnd(5)} [${scope}] ${msg}${tail}`;
}

function safe(v: unknown) {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export function createLogger(scope: string) {
  return {
    info: (msg: string, extra?: unknown) => console.log(fmt("INFO", scope, msg, extra)),
    warn: (msg: string, extra?: unknown) => console.warn(fmt("WARN", scope, msg, extra)),
    error: (msg: string, extra?: unknown) => console.error(fmt("ERR", scope, msg, extra)),
    debug: (msg: string, extra?: unknown) => {
      if (process.env.DEBUG) console.log(fmt("DEBUG", scope, msg, extra));
    },
  };
}

export const log = createLogger("app");