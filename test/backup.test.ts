import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BackupManager } from "../src/backup";

describe("Disky backup and restore", () => {
  it("round-trips all durable stores and rejects unknown files", () => {
    const directory = mkdtempSync(join(tmpdir(), "disky-backup-"));
    try {
      for (const name of ["snapshots-v1.json", "resource-history-v1.json", "control-v1.json"]) writeFileSync(join(directory, name), JSON.stringify({ schema_version: 1, marker: name }));
      const manager = new BackupManager(directory, () => new Date("2026-08-12T00:00:00Z"));
      const backup = manager.create();
      writeFileSync(join(directory, "control-v1.json"), JSON.stringify({ schema_version: 1, marker: "changed" }));
      manager.restore(backup);
      expect(JSON.parse(readFileSync(join(directory, "control-v1.json"), "utf8")).marker).toBe("control-v1.json");
      expect(() => manager.restore({ ...backup, files: { ...backup.files, "secret.txt": {} } })).toThrow(/unsupported file/);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});
