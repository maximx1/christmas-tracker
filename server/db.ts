import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";
import { config } from "./config.ts";

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

export const db = new DatabaseSync(config.dbPath);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA busy_timeout = 5000;");

const NOW = `(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;

// Append new migrations to the end; never edit an existing one.
const migrations: string[] = [
  `
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  expires_at TEXT NOT NULL
);

CREATE TABLE lists (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  year INTEGER,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);

CREATE TABLE people (
  id INTEGER PRIMARY KEY,
  list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,
  notes TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  UNIQUE (list_id, name)
);

CREATE TABLE list_members (
  list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')),
  person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (list_id, user_id)
);
CREATE UNIQUE INDEX list_members_person ON list_members(list_id, person_id) WHERE person_id IS NOT NULL;

CREATE TABLE gifts (
  id INTEGER PRIMARY KEY,
  list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  cost_cents INTEGER,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  status TEXT NOT NULL DEFAULT 'bought' CHECK (status IN ('planned','bought','wrapped','given')),
  giver TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  hidden_from_recipient INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE INDEX gifts_list_person ON gifts(list_id, person_id);

CREATE TABLE api_tokens (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  list_id INTEGER REFERENCES lists(id) ON DELETE CASCADE,
  read_only INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  last_used_at TEXT
);
`,
  // Three levels of secrecy for the recipient; existing rows keep the old "hidden" behaviour.
  `
ALTER TABLE gifts ADD COLUMN show_as_secret INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gifts ADD COLUMN secret_hides_cost INTEGER NOT NULL DEFAULT 1;
`,
  // "Only me": a gift visible only to the user it is private to (NULL = not private).
  `
ALTER TABLE gifts ADD COLUMN private_to INTEGER REFERENCES users(id) ON DELETE CASCADE;
`,
];

function migrate(): void {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  let version = row.user_version;
  while (version < migrations.length) {
    db.exec("BEGIN");
    try {
      db.exec(migrations[version]!);
      version += 1;
      db.exec(`PRAGMA user_version = ${version}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
}
migrate();

// ---- tiny typed helpers ---------------------------------------------------

export function get<T>(sql: string, ...params: SQLInputValue[]): T | undefined {
  return db.prepare(sql).get(...params) as unknown as T | undefined;
}

export function all<T>(sql: string, ...params: SQLInputValue[]): T[] {
  return db.prepare(sql).all(...params) as unknown as T[];
}

export function run(sql: string, ...params: SQLInputValue[]): { changes: number; id: number } {
  const r = db.prepare(sql).run(...params);
  return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
}

/** Run `fn` in a transaction. With `rollback` the work is always undone (dry runs). Not re-entrant. */
export function tx<T>(fn: () => T, rollback = false): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec(rollback ? "ROLLBACK" : "COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}
