import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { relations } from "./relations.js";
import * as schema from "./schema.js";

export type Db = Awaited<ReturnType<typeof openDb>>;

export async function openDb(url: string, migrationsFolder: string) {
  const client = createClient({ url, timeout: 10_000 });

  await client.execute("PRAGMA foreign_keys = ON");

  if (url !== ":memory:") {
    await client.execute("PRAGMA journal_mode = WAL");
  }

  const db = drizzle({ client, relations });
  await migrate(db, { migrationsFolder });

  const owners = {
    project: "ROW.id",
    canvas: "ROW.project_id",
    canvas_node: "(SELECT project_id FROM canvas WHERE id=ROW.canvas_id)",
    canvas_edge: "(SELECT project_id FROM canvas WHERE id=ROW.canvas_id)",
    canvas_agent: "(SELECT project_id FROM canvas WHERE id=ROW.canvas_id)",
    chat_message: "(SELECT project_id FROM canvas WHERE id=ROW.canvas_id)",
    memory_entry: "ROW.project_id",
    attempt: "ROW.project_id",
    attempt_event: "(SELECT project_id FROM attempt WHERE id=ROW.attempt_id)",
  };
  await client.batch(
    [
      "CREATE TABLE IF NOT EXISTS folder_revision(project_id TEXT PRIMARY KEY, revision INTEGER NOT NULL)",
      ...Object.entries(owners).flatMap(([table, expression]) =>
        ["insert", "update", "delete"].map((action) => {
          const owner = expression.replace(
            "ROW.",
            action === "delete" ? "OLD." : "NEW.",
          );
          return `CREATE TRIGGER IF NOT EXISTS folder_${table}_${action} AFTER ${action} ON ${table} WHEN ${owner} IS NOT NULL BEGIN
INSERT INTO folder_revision VALUES (${owner},1) ON CONFLICT(project_id) DO UPDATE SET revision=revision+1;
END`;
        }),
      ),
    ],
    "write",
  );
  return db;
}

export { relations, schema };
