import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

describe("Database Migration 0026_v4_5_model_quotas.sql (T-M1.4.2)", () => {
  const migrationPath = path.resolve(process.cwd(), "migrations/0026_v4_5_model_quotas.sql");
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
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-migration-0026-"));
    dbPath = path.join(tmpDir, "test.db");

    const migrationsDir = path.resolve(process.cwd(), "migrations");
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql") && f < "0026_")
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

  it("applies 0026_v4_5_model_quotas.sql cleanly and adds modality, audio_seconds, question_count to cost_ledger", () => {
    expect(fs.existsSync(migrationPath)).toBe(true);
    const sql = fs.readFileSync(migrationPath, "utf-8");
    expect(() => runSql(sql)).not.toThrow();

    const cols = queryJson<Array<{ name: string; dflt_value: string | null }>>("PRAGMA table_info(cost_ledger);");
    const colMap = new Map(cols.map((c) => [c.name, c.dflt_value]));

    expect(colMap.has("modality")).toBe(true);
    expect(colMap.get("modality")).toBe("'chat'");

    expect(colMap.has("audio_seconds")).toBe(true);
    expect(colMap.get("audio_seconds")).toBe("0");

    expect(colMap.has("question_count")).toBe(true);
    expect(colMap.get("question_count")).toBe("0");
  });
});
