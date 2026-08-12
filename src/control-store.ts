import type { ActionAuditRecord, DiskyRuntimeSettings, ResourceBinding } from "./types";

const fs = require("node:fs");
const path = require("node:path");

export interface ControlDatabase {
  schema_version: 1;
  settings_initialized: boolean;
  settings: DiskyRuntimeSettings;
  bindings: Record<string, ResourceBinding>;
  action_audit: Record<string, ActionAuditRecord>;
}

export const DEFAULT_RUNTIME_SETTINGS: DiskyRuntimeSettings = {
  default_ttl_seconds: 300,
  patrol_enabled: true,
  container_actions_enabled: false,
  container_memory_warning_percent: 85,
  container_memory_critical_percent: 95,
};

export class JsonFileControlStore {
  private readonly file: string;
  private readonly temporaryFile: string;

  constructor(storageDirectory: string) {
    this.file = path.join(storageDirectory, "control-v1.json");
    this.temporaryFile = `${this.file}.tmp`;
  }

  load(): ControlDatabase {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    if (!fs.existsSync(this.file)) return emptyControlDatabase();
    const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
    if (parsed?.schema_version !== 1 || !isObject(parsed.settings) || !isObject(parsed.bindings)) {
      throw new Error("unsupported Disky control database schema");
    }
    return { ...parsed, settings_initialized: parsed.settings_initialized === true, action_audit: isObject(parsed.action_audit) ? parsed.action_audit : {} } as ControlDatabase;
  }

  save(database: ControlDatabase): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.temporaryFile, `${JSON.stringify(database)}\n`, { mode: 0o600 });
    fs.renameSync(this.temporaryFile, this.file);
  }
}

export function emptyControlDatabase(): ControlDatabase {
  return { schema_version: 1, settings_initialized: false, settings: { ...DEFAULT_RUNTIME_SETTINGS }, bindings: {}, action_audit: {} };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
