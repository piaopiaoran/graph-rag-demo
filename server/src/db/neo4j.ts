import neo4j, { type Driver, type Session } from "neo4j-driver";
import { config } from "../config";
import { log } from "../logger";

let driver: Driver | null = null;

const CONSTRAINTS = [
  "CREATE CONSTRAINT entity_canonical IF NOT EXISTS FOR (e:Entity) REQUIRE e.canonical IS UNIQUE",
  "CREATE CONSTRAINT chunk_id IF NOT EXISTS FOR (c:Chunk) REQUIRE c.id IS UNIQUE",
  "CREATE CONSTRAINT document_id IF NOT EXISTS FOR (d:Document) REQUIRE d.id IS UNIQUE",
  "CREATE INDEX entity_id IF NOT EXISTS FOR (e:Entity) ON (e.id)",
  "CREATE INDEX entity_name IF NOT EXISTS FOR (e:Entity) ON (e.name)",
  "CREATE INDEX entity_type IF NOT EXISTS FOR (e:Entity) ON (e.type)",
];

export async function initNeo4j(): Promise<void> {
  driver = neo4j.driver(
    config.neo4j.uri,
    neo4j.auth.basic(config.neo4j.user, config.neo4j.password)
  );
  await driver.verifyConnectivity();
  await withSession(async (s) => {
    for (const ddl of CONSTRAINTS) await s.run(ddl);
  });
  log.info(`neo4j connected ${config.neo4j.uri} db=${config.neo4j.database}`);
}

export async function closeNeo4j(): Promise<void> {
  if (driver) await driver.close();
  driver = null;
}

function db(): Driver {
  if (!driver) throw new Error("neo4j driver not initialised");
  return driver;
}

export async function withSession<T>(fn: (s: Session) => Promise<T>): Promise<T> {
  const s = db().session({ database: config.neo4j.database });
  try {
    return await fn(s);
  } finally {
    await s.close();
  }
}

export async function cy<R = Record<string, unknown>>(
  cypher: string,
  params: Record<string, unknown> = {}
): Promise<R[]> {
  return withSession(async (s) => {
    const res = await s.run(cypher, params);
    return res.records.map((r) => r.toObject() as R);
  });
}

/** UNWIND 批量写，控制单次事务大小 */
export async function writeBatches(
  cypher: string,
  rows: Record<string, unknown>[],
  batch = 200
): Promise<void> {
  if (!rows.length) return;
  await withSession(async (s) => {
    for (let i = 0; i < rows.length; i += batch) {
      await s.run(cypher, { rows: rows.slice(i, i + batch) });
    }
  });
}

export async function pingNeo4j(): Promise<boolean> {
  try {
    await cy("RETURN 1 AS ok");
    return true;
  } catch {
    return false;
  }
}

export const int = neo4j.int;