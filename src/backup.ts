const fs = require("node:fs");
const path = require("node:path");

const FILES = ["snapshots-v1.json", "resource-history-v1.json", "control-v1.json"] as const;

export interface DiskyBackup {
  format: "komari-disky-backup";
  schema_version: 1;
  created_at: string;
  files: Record<string, unknown>;
}

export class BackupManager {
  constructor(private readonly directory: string, private readonly now = () => new Date()) {}

  create(): DiskyBackup {
    const files: Record<string, unknown> = {};
    for (const name of FILES) {
      const file = path.join(this.directory, name);
      files[name] = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
    }
    return { format: "komari-disky-backup", schema_version: 1, created_at: this.now().toISOString(), files };
  }

  restore(input: unknown, validate?: (directory: string) => void): void {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("backup must be an object");
    const backup = input as Partial<DiskyBackup>;
    if (backup.format !== "komari-disky-backup" || backup.schema_version !== 1 || !backup.files || typeof backup.files !== "object") {
      throw new Error("unsupported Disky backup format");
    }
    const files = backup.files as Record<string, unknown>;
    const unknown = Object.keys(files).filter((name) => !FILES.includes(name as typeof FILES[number]));
    if (unknown.length) throw new Error(`backup contains unsupported file: ${unknown[0]}`);
    const missing = FILES.filter((name) => !(name in files));
    if (missing.length) throw new Error(`backup is missing required file: ${missing[0]}`);
    for (const [name, value] of Object.entries(files)) validateFile(name, value);
    fs.mkdirSync(this.directory, { recursive: true });
    const restoreDirectory = path.join(this.directory, `.restore-${Date.now()}`);
    fs.mkdirSync(restoreDirectory, { mode: 0o700 });
    const originals = new Map<string, Buffer | null>();
    try {
      for (const name of FILES) {
        const target = path.join(this.directory, name);
        originals.set(name, fs.existsSync(target) ? fs.readFileSync(target) : null);
        if (files[name] !== null) fs.writeFileSync(path.join(restoreDirectory, name), `${JSON.stringify(files[name])}\n`, { mode: 0o600 });
      }
      validate?.(restoreDirectory);
      try {
        for (const name of FILES) {
          const target = path.join(this.directory, name);
          if (files[name] === null) fs.rmSync(target, { force: true });
          else fs.renameSync(path.join(restoreDirectory, name), target);
        }
      } catch (error) {
        for (const name of FILES) {
          const target = path.join(this.directory, name);
          const original = originals.get(name);
          if (original === null) fs.rmSync(target, { force: true });
          else if (original) fs.writeFileSync(target, original, { mode: 0o600 });
        }
        throw error;
      }
    } finally { fs.rmSync(restoreDirectory, { recursive: true, force: true }); }
  }
}

function validateFile(name: string, value: unknown): void {
  if (value === null) return;
  if (!value || typeof value !== "object" || Array.isArray(value) || (value as { schema_version?: unknown }).schema_version !== 1) {
    throw new Error(`${name} has an unsupported schema`);
  }
  const record = value as Record<string, unknown>;
  const object = (field: string) => record[field] !== null && typeof record[field] === "object" && !Array.isArray(record[field]);
  if (name === "snapshots-v1.json" && !["snapshots", "active_generations", "watermarks", "retired_generations", "alerts"].every(object)) {
    throw new Error(`${name} has an invalid structure`);
  }
  if (name === "resource-history-v1.json" && !object("series")) throw new Error(`${name} has an invalid structure`);
  if (name === "control-v1.json" && (!object("settings") || !object("bindings") || !object("action_audit"))) {
    throw new Error(`${name} has an invalid structure`);
  }
}
