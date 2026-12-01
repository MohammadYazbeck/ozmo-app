import type { DatabaseSync } from "node:sqlite";

/** Adds new content workflow statuses without deleting or rewriting any rows. */
export function migrateContentStatuses(database: DatabaseSync) {
  const row = database
    .prepare(
      "SELECT sql FROM sqlite_schema WHERE type='table' AND name='content_entries'",
    )
    .get() as { sql: string } | undefined;
  if (!row || row.sql.includes("'rejected'")) return;

  const updated = row.sql.replace(/'posted'(\s*\))/g, "'posted','rejected'$1");
  if (updated === row.sql) {
    throw new Error(
      "Content status migration could not update the status constraint.",
    );
  }

  const dependent = database
    .prepare(
      "SELECT sql FROM sqlite_schema WHERE tbl_name='content_entries' AND type IN ('index','trigger') AND sql IS NOT NULL",
    )
    .all() as { sql: string }[];
  const columns = (
    database.prepare('PRAGMA table_info("content_entries")').all() as {
      name: string;
    }[]
  )
    .map(({ name }) => `"${name.replaceAll('"', '""')}"`)
    .join(",");
  const temporary = "content_entries_status_upgrade";
  const create = updated.replace(
    /^CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|\w+)/i,
    `CREATE TABLE "${temporary}"`,
  );

  database.exec("PRAGMA foreign_keys=OFF");
  try {
    database.exec("BEGIN IMMEDIATE");
    database.exec(create);
    database.exec(
      `INSERT INTO "${temporary}" (${columns}) SELECT ${columns} FROM "content_entries"`,
    );
    database.exec('DROP TABLE "content_entries"');
    database.exec(`ALTER TABLE "${temporary}" RENAME TO "content_entries"`);
    for (const item of dependent) database.exec(item.sql);
    if (database.prepare("PRAGMA foreign_key_check").all().length) {
      throw new Error(
        "Content status migration failed foreign-key verification.",
      );
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  } finally {
    database.exec("PRAGMA foreign_keys=ON");
  }
}
