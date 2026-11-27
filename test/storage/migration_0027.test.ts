import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

describe("Database Migration 0027_interactions_affinity.sql (T-M2.1.2)", () => {
  const migrationPath = path.resolve(process.cwd(), "migrations/0027_interactions_affinity.sql");
  let tmpDir: string;
  let dbPath: string;

  const runSql = (sql: string): string => {
    return execSync(`sqlite3 "${dbPath}"`, {
      input: sql,
      encoding: "utf-8",
    });
  };

  const queryJson = <T>(sql: string): T => {
    const raw = execSync(`sqlite3 -json "${dbPath}"`, {
      input: sql,
      encoding: "utf-8",
    });
    return raw.trim() ? JSON.parse(raw) : ([] as unknown as T);
  };

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-migration-0027-"));
    dbPath = path.join(tmpDir, "test.db");

    const migrationsDir = path.resolve(process.cwd(), "migrations");
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql") && f < "0027_")
      .sort();

    for (const file of files) {
      const p = path.join(migrationsDir, file);
      runSql(fs.readFileSync(p, "utf-8"));
    }
  });

  afterAll(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("applies 0027_interactions_affinity.sql cleanly and creates interaction_affinity with settled flag and indexes", () => {
    expect(fs.existsSync(migrationPath)).toBe(true);
    const sql = fs.readFileSync(migrationPath, "utf-8");
    expect(() => runSql(sql)).not.toThrow();

    const cols = queryJson<Array<{ name: string; type: string; notnull: number; dflt_value: string | null }>>(
      "PRAGMA table_info(interaction_affinity);"
    );
    const colMap = new Map(cols.map((c) => [c.name, c]));

    expect(colMap.has("interaction_id")).toBe(true);
    expect(colMap.has("virtual_id")).toBe(true);
    expect(colMap.has("tenant_id")).toBe(true);
    expect(colMap.has("provider")).toBe(true);
    expect(colMap.has("key_id")).toBe(true);
    expect(colMap.has("model")).toBe(true);
    expect(colMap.has("encrypted_history_b64")).toBe(true);
    expect(colMap.has("history_nonce_b64")).toBe(true);
    expect(colMap.has("history_bytes")).toBe(true);
    expect(colMap.get("settled")?.dflt_value).toBe("0");
    expect(colMap.has("created_at")).toBe(true);
    expect(colMap.has("expires_at")).toBe(true);

    const indexes = queryJson<Array<{ name: string }>>("PRAGMA index_list(interaction_affinity);");
    const idxNames = new Set(indexes.map((i) => i.name));
    expect(idxNames.has("idx_interaction_affinity_tenant")).toBe(true);
    expect(idxNames.has("idx_interaction_affinity_virtual")).toBe(true);
    expect(idxNames.has("idx_interaction_affinity_expires")).toBe(true);
  });
});
