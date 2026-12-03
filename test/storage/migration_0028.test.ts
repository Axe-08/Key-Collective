import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

describe("Database Migration 0028_quota_clusters.sql (T-M5.2.2)", () => {
  const migrationPath = path.resolve(process.cwd(), "migrations/0028_quota_clusters.sql");
  let tmpDir: string;
  let dbPath: string;

  const runSql = (sql: string): string =>
    execSync(`sqlite3 "${dbPath}"`, { input: sql, encoding: "utf-8" });

  const queryJson = <T>(sql: string): T => {
    const raw = execSync(`sqlite3 -json "${dbPath}"`, { input: sql, encoding: "utf-8" });
    return raw.trim() ? JSON.parse(raw) : ([] as unknown as T);
  };

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-migration-0028-"));
    dbPath = path.join(tmpDir, "test.db");
    const migrationsDir = path.resolve(process.cwd(), "migrations");
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql") && f < "0028_")
      .sort();
    for (const file of files) {
      runSql(fs.readFileSync(path.join(migrationsDir, file), "utf-8"));
    }
  });

  afterAll(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("applies 0028_quota_clusters.sql cleanly and creates quota_clusters and quota_cluster_members", () => {
    expect(fs.existsSync(migrationPath)).toBe(true);
    const sql = fs.readFileSync(migrationPath, "utf-8");
    expect(() => runSql(sql)).not.toThrow();

    const cols = queryJson<Array<{ name: string }>>("PRAGMA table_info(quota_clusters);");
    const colNames = new Set(cols.map((c) => c.name));
    expect(colNames.has("cluster_id")).toBe(true);
    expect(colNames.has("provider")).toBe(true);
    expect(colNames.has("cluster_size")).toBe(true);
    expect(colNames.has("shared_rpm_cap")).toBe(true);
    expect(colNames.has("updated_at")).toBe(true);

    const memberCols = queryJson<Array<{ name: string }>>("PRAGMA table_info(quota_cluster_members);");
    const memberNames = new Set(memberCols.map((c) => c.name));
    expect(memberNames.has("cluster_id")).toBe(true);
    expect(memberNames.has("key_id")).toBe(true);
    expect(memberNames.has("tenant_id")).toBe(true);
  });
});
