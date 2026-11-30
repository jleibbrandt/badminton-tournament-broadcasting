// Storage: one SQLite file in the user's folder. Each tournament is stored
// whole as JSON; tournaments are small, and it keeps every save atomic.
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { TournamentSummary } from "../shared/protocol";
import type { Tournament } from "../shared/tournament";

export const dataDir = process.env.SCOREBOARD_DATA ?? join(homedir(), ".badminton-scoreboard");
mkdirSync(dataDir, { recursive: true });

const db = new Database(join(dataDir, "scoreboard.db"));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS tournaments (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    body TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    data BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

const listQuery = db.query<{ id: string; name: string; updatedAt: number }, []>(
  "SELECT id, name, updated_at AS updatedAt FROM tournaments ORDER BY updated_at DESC",
);
const loadQuery = db.query<{ body: string }, [string]>("SELECT body FROM tournaments WHERE id = ?");
const saveQuery = db.query(
  `INSERT INTO tournaments (id, name, updated_at, body) VALUES (?1, ?2, ?3, ?4)
   ON CONFLICT(id) DO UPDATE SET name = ?2, updated_at = ?3, body = ?4`,
);
const deleteQuery = db.query("DELETE FROM tournaments WHERE id = ?");
const getSettingQuery = db.query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?");
const setSettingQuery = db.query(
  "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2",
);

export function listTournaments(): TournamentSummary[] {
  return listQuery.all();
}

export function loadTournament(id: string): Tournament | null {
  const row = loadQuery.get(id);
  return row ? (JSON.parse(row.body) as Tournament) : null;
}

export function saveTournament(doc: Tournament): void {
  saveQuery.run(doc.id, doc.name, Date.now(), JSON.stringify(doc));
}

export function deleteTournament(id: string): void {
  deleteQuery.run(id);
}

export function getSetting<T>(key: string): T | null {
  const row = getSettingQuery.get(key);
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export function setSetting(key: string, value: unknown): void {
  setSettingQuery.run(key, JSON.stringify(value));
}

const savePhotoQuery = db.query("INSERT INTO photos (id, type, data) VALUES (?, ?, ?)");
const loadPhotoQuery = db.query<{ type: string; data: Uint8Array }, [string]>(
  "SELECT type, data FROM photos WHERE id = ?",
);

/** Stores a player portrait and returns its id. */
export function savePhoto(type: string, data: Uint8Array): string {
  const id = crypto.randomUUID();
  savePhotoQuery.run(id, type, data);
  return id;
}

export function loadPhoto(id: string): { type: string; data: Uint8Array } | null {
  return loadPhotoQuery.get(id);
}
