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
      if (fs.existsSync(file)) files[name] = JSON.parse(fs.readFileSync(file, "utf8"));
    }
    return { format: "komari-disky-backup", schema_version: 1, created_at: this.now().toISOString(), files };
  }

  restore(input: unknown): void {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("backup must be an object");
    const backup = input as Partial<DiskyBackup>;
    if (backup.format !== "komari-disky-backup" || backup.schema_version !== 1 || !backup.files || typeof backup.files !== "object") {
      throw new Error("unsupported Disky backup format");
    }
    const files = backup.files as Record<string, unknown>;
    const unknown = Object.keys(files).filter((name) => !FILES.includes(name as typeof FILES[number]));
    if (unknown.length) throw new Error(`backup contains unsupported file: ${unknown[0]}`);
    for (const [name, value] of Object.entries(files)) validateFile(name, value);
    fs.mkdirSync(this.directory, { recursive: true });
    const restoreDirectory = path.join(this.directory, `.restore-${Date.now()}`);
    fs.mkdirSync(restoreDirectory, { mode: 0o700 });
    try {
      for (const [name, value] of Object.entries(files)) fs.writeFileSync(path.join(restoreDirectory, name), `${JSON.stringify(value)}\n`, { mode: 0o600 });
      for (const name of Object.keys(files)) fs.renameSync(path.join(restoreDirectory, name), path.join(this.directory, name));
    } finally { fs.rmSync(restoreDirectory, { recursive: true, force: true }); }
  }
}

function validateFile(name: string, value: unknown): void {
  if (!value || typeof value !== "object" || Array.isArray(value) || (value as { schema_version?: unknown }).schema_version !== 1) {
    throw new Error(`${name} has an unsupported schema`);
  }
}
