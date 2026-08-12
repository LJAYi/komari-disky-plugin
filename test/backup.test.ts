import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BackupManager } from "../src/backup";

describe("Disky backup and restore", () => {
  it("round-trips all durable stores and rejects unknown files", () => {
    const directory = mkdtempSync(join(tmpdir(), "disky-backup-"));
    try {
      const values = {
        "snapshots-v1.json": { schema_version: 1, snapshots: {}, active_generations: {}, watermarks: {}, retired_generations: {}, alerts: {} },
        "resource-history-v1.json": { schema_version: 1, series: {} },
        "control-v1.json": { schema_version: 1, settings_initialized: true, settings: {}, bindings: {}, action_audit: {} },
      };
      for (const [name,value] of Object.entries(values)) writeFileSync(join(directory, name), JSON.stringify(value));
      const manager = new BackupManager(directory, () => new Date("2026-08-12T00:00:00Z"));
      const backup = manager.create();
      writeFileSync(join(directory, "control-v1.json"), JSON.stringify({ schema_version: 1, marker: "changed" }));
      manager.restore(backup);
      expect(JSON.parse(readFileSync(join(directory, "control-v1.json"), "utf8")).settings_initialized).toBe(true);
      expect(() => manager.restore({ ...backup, files: { ...backup.files, "secret.txt": {} } })).toThrow(/unsupported file/);
      expect(() => manager.restore({ ...backup, files: { ...backup.files, "control-v1.json": { schema_version: 1 } } })).toThrow(/invalid structure/);
      expect(() => manager.restore({ ...backup, files: { "control-v1.json": values["control-v1.json"] } })).toThrow(/missing required file/);
      expect(() => manager.restore(backup, () => { throw new Error("dry-run rejected"); })).toThrow(/dry-run rejected/);
      expect(JSON.parse(readFileSync(join(directory, "control-v1.json"), "utf8")).settings_initialized).toBe(true);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});
