import { randomUUID } from "node:crypto";
import {
  DEFAULT_RUNTIME_SETTINGS,
  type ControlDatabase,
  type JsonFileControlStore,
} from "./control-store";
import type { ActionAuditRecord, DiskyRuntimeSettings, ResourceBinding } from "./types";
import { LIMITS } from "./validation";

const ID = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,254}$/;

export class ControlRegistry {
  private database: ControlDatabase;

  constructor(private readonly store: JsonFileControlStore, private readonly now = () => new Date()) {
    this.database = store.load();
  }

  settings(): DiskyRuntimeSettings {
    return { ...this.database.settings };
  }

  updateSettings(input: unknown): DiskyRuntimeSettings {
    const value = object(input, "settings");
    const allowed = new Set(Object.keys(DEFAULT_RUNTIME_SETTINGS));
    for (const key of Object.keys(value)) if (!allowed.has(key)) throw new Error(`unknown setting: ${key}`);
    const current = this.database.settings;
    const warning = integer(value.container_memory_warning_percent, current.container_memory_warning_percent, 1, 99);
    const critical = integer(value.container_memory_critical_percent, current.container_memory_critical_percent, 2, 100);
    if (warning >= critical) throw new Error("memory warning threshold must be lower than critical threshold");
    const next: DiskyRuntimeSettings = {
      default_ttl_seconds: integer(value.default_ttl_seconds, current.default_ttl_seconds, LIMITS.minTTLSeconds, LIMITS.maxTTLSeconds),
      patrol_enabled: boolean(value.patrol_enabled, current.patrol_enabled),
      container_actions_enabled: boolean(value.container_actions_enabled, current.container_actions_enabled),
      container_memory_warning_percent: warning,
      container_memory_critical_percent: critical,
    };
    this.database.settings = next;
    this.database.settings_initialized = true;
    this.store.save(this.database);
    return { ...next };
  }

  initialized(): boolean { return this.database.settings_initialized; }

  bindings(): ResourceBinding[] {
    return Object.values(this.database.bindings).sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  bind(input: unknown): ResourceBinding {
    const value = object(input, "binding");
    const identity = {
      source_client_uuid: identifier(value.source_client_uuid, "source_client_uuid"),
      provider: identifier(value.provider, "provider"),
      provider_instance: identifier(value.provider_instance, "provider_instance"),
      resource_id: identifier(value.resource_id, "resource_id"),
      target_client_uuid: identifier(value.target_client_uuid, "target_client_uuid"),
    };
    const existing = Object.values(this.database.bindings).find((item) =>
      item.source_client_uuid === identity.source_client_uuid && item.provider === identity.provider &&
      item.provider_instance === identity.provider_instance && item.resource_id === identity.resource_id);
    const timestamp = this.now().toISOString();
    const binding: ResourceBinding = existing
      ? { ...existing, ...identity, updated_at: timestamp }
      : { id: randomUUID(), ...identity, created_at: timestamp, updated_at: timestamp };
    this.database.bindings[binding.id] = binding;
    this.store.save(this.database);
    return { ...binding };
  }

  remove(id: string): boolean {
    if (!this.database.bindings[id]) return false;
    delete this.database.bindings[id];
    this.store.save(this.database);
    return true;
  }

  actions(): ActionAuditRecord[] {
    return Object.values(this.database.action_audit).sort((a, b) => b.requested_at.localeCompare(a.requested_at));
  }

  beginAction(input: Omit<ActionAuditRecord, "id" | "requested_at" | "status">): ActionAuditRecord {
    const record: ActionAuditRecord = { id: randomUUID(), requested_at: this.now().toISOString(), status: "submitting", ...input };
    this.database.action_audit[record.id] = record;
    this.trimActions();
    this.store.save(this.database);
    return { ...record };
  }

  finishAction(id: string, result: { task_id?: string; error?: string }): ActionAuditRecord {
    const record = this.database.action_audit[id];
    if (!record) throw new Error("action audit record not found");
    record.status = result.error ? "failed" : "submitted";
    if (result.task_id) record.task_id = result.task_id;
    if (result.error) record.error = result.error.slice(0, 1000);
    this.store.save(this.database);
    return { ...record };
  }

  private trimActions(): void {
    const keep = Object.values(this.database.action_audit).sort((a, b) => b.requested_at.localeCompare(a.requested_at)).slice(0, 1000);
    this.database.action_audit = Object.fromEntries(keep.map((record) => [record.id, record]));
  }
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${field} must be an object`);
  return value as Record<string, unknown>;
}

function identifier(value: unknown, field: string): string {
  if (typeof value !== "string" || !ID.test(value)) throw new Error(`${field} is invalid`);
  return value;
}

function integer(value: unknown, fallback: number, minimum: number, maximum: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || Number(value) < minimum || Number(value) > maximum) {
    throw new Error(`value must be an integer from ${minimum} to ${maximum}`);
  }
  return Number(value);
}

function boolean(value: unknown, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new Error("value must be boolean");
  return value;
}
