import type {
  ApplyResult,
  AlertRecord,
  HealthIssue,
  HealthPolicy,
  HealthSummary,
  ResourceSnapshotInput,
  SnapshotDatabase,
  SnapshotOverview,
  SnapshotScope,
  SnapshotStore,
  SnapshotSummary,
  SnapshotWatermark,
  StoredSnapshot,
} from "./types";

export type SnapshotRejection = "stale" | "retired" | "conflict";

export class SnapshotRejectedError extends Error {
  constructor(
    readonly reason: SnapshotRejection,
    message: string,
  ) {
    super(message);
    this.name = "SnapshotRejectedError";
  }
}

const MAX_SCOPES_PER_CLIENT = 32;
const MAX_SCOPES_TOTAL = 512;
const MAX_GENERATIONS_PER_SCOPE = 1024;
// The registry stores latest snapshots, not historical telemetry. Keeping an
// abandoned scope for a week makes removed test providers look like a live
// critical outage for days. Retain stale data for one day so operators can
// diagnose a recent disappearance, then remove it from health and navigation.
const STALE_RETENTION_MS = 24 * 60 * 60 * 1000;
const DEFAULT_HEALTH_POLICY: HealthPolicy = {
  container_memory_warning_percent: 85,
  container_memory_critical_percent: 95,
};

export interface SnapshotView extends StoredSnapshot {
  stale: boolean;
}

export class SnapshotRegistry {
  private database: SnapshotDatabase;

  constructor(
    private readonly store: SnapshotStore,
    private readonly now: () => Date = () => new Date(),
    private policy: HealthPolicy = DEFAULT_HEALTH_POLICY,
  ) {
    this.database = normalizeDatabase(store.load());
  }

  setHealthPolicy(policy: HealthPolicy): void {
    this.policy = policy;
    this.reconcileAlerts(this.now());
    this.persist();
  }

  apply(sourceClientUUID: string, input: ResourceSnapshotInput, defaultTTLSeconds: number): ApplyResult {
    const scope = scopeKey({
      source_client_uuid: sourceClientUUID,
      provider: input.provider,
      provider_instance: input.provider_instance,
    });
    const activeGeneration = this.database.active_generations[scope];
    const retired = this.database.retired_generations[scope] || {};
    const watermarks = this.database.watermarks[scope] || {};
    const watermark = watermarks[input.generation_id];

    if (retired[input.generation_id]) {
      throw new SnapshotRejectedError("retired", "generation_id has been retired");
    }

    if (activeGeneration === input.generation_id) {
      if (!watermark) {
        throw new SnapshotRejectedError("conflict", "active generation has no watermark");
      }
      if (input.snapshot_id === watermark.snapshot_id) {
        if (input.sequence === watermark.sequence) return { status: "duplicate", watermark };
        throw new SnapshotRejectedError(
          "conflict",
          "snapshot_id is already associated with another sequence",
        );
      }
      if (input.sequence < watermark.sequence) {
        throw new SnapshotRejectedError("stale", "sequence is older than the active watermark");
      }
      if (input.sequence === watermark.sequence) {
        throw new SnapshotRejectedError("conflict", "sequence already belongs to another snapshot_id");
      }
    } else {
      if (input.sequence !== 1) {
        throw new SnapshotRejectedError("conflict", "a new generation must start at sequence 1");
      }
      if (watermark) {
        // A non-active generation with durable history is never allowed to
        // become active again, even if an older database omitted its retired marker.
        throw new SnapshotRejectedError("retired", "generation_id is no longer active");
      }
      if (!activeGeneration) this.assertScopeCapacity(sourceClientUUID);
      this.assertGenerationCapacity(scope);
    }

    const receivedAt = this.now();
    const ttlSeconds = input.ttl_seconds ?? defaultTTLSeconds;
    const snapshot: StoredSnapshot = {
      ...input,
      ttl_seconds: ttlSeconds,
      source_client_uuid: sourceClientUUID,
      received_at: receivedAt.toISOString(),
      expires_at: new Date(receivedAt.getTime() + ttlSeconds * 1000).toISOString(),
    };

    if (activeGeneration && activeGeneration !== input.generation_id) {
      this.database.retired_generations[scope] ||= {};
      this.database.retired_generations[scope][activeGeneration] = receivedAt.toISOString();
    }
    this.database.active_generations[scope] = input.generation_id;
    this.database.watermarks[scope] ||= {};
    this.database.watermarks[scope][input.generation_id] = watermarkFrom(snapshot);
    this.database.snapshots[scope] = snapshot;
    this.reconcileAlerts(receivedAt);
    this.persist();
    return { status: "accepted", snapshot };
  }

  list(filter: Partial<SnapshotScope> = {}): SnapshotView[] {
    const now = this.now().getTime();
    return Object.values(this.database.snapshots)
      .filter((snapshot) =>
        (!filter.source_client_uuid || snapshot.source_client_uuid === filter.source_client_uuid) &&
        (!filter.provider || snapshot.provider === filter.provider) &&
        (!filter.provider_instance || snapshot.provider_instance === filter.provider_instance),
      )
      .map((snapshot) => ({ ...snapshot, stale: Date.parse(snapshot.expires_at) <= now }))
      .sort((left, right) => left.source_client_uuid.localeCompare(right.source_client_uuid) ||
        left.provider.localeCompare(right.provider) ||
        left.provider_instance.localeCompare(right.provider_instance));
  }

  overview(): SnapshotOverview {
    const snapshots = Object.values(this.database.snapshots);
    const now = this.now().getTime();
    return {
      clients: new Set(snapshots.map((snapshot) => snapshot.source_client_uuid)).size,
      providers: new Set(snapshots.map((snapshot) => snapshot.provider)).size,
      snapshots: snapshots.length,
      resources: snapshots.reduce((sum, snapshot) => sum + snapshot.resources.length, 0),
      relationships: snapshots.reduce((sum, snapshot) => sum + snapshot.relationships.length, 0),
      stale: snapshots.filter((snapshot) => Date.parse(snapshot.expires_at) <= now).length,
      generated_at: this.now().toISOString(),
    };
  }

  health(): HealthSummary {
    const now = this.now();
    const issues = Object.values(this.database.snapshots).flatMap((snapshot) =>
      snapshotHealthIssues(snapshot, now, this.policy),
    ).sort((left, right) => severityRank(right.severity) - severityRank(left.severity) ||
      left.source_client_uuid.localeCompare(right.source_client_uuid) ||
      left.provider.localeCompare(right.provider) ||
      (left.resource_name || left.resource_id || "").localeCompare(right.resource_name || right.resource_id || ""));
    const warning = issues.filter((issue) => issue.severity === "warning").length;
    const critical = issues.filter((issue) => issue.severity === "critical").length;
    return {
      status: critical > 0 ? "critical" : warning > 0 ? "warning" : "healthy",
      warning,
      critical,
      issues,
      generated_at: now.toISOString(),
    };
  }

  alerts(): AlertRecord[] {
    if (this.reconcileAlerts(this.now())) this.persist();
    return Object.values(this.database.alerts)
      .sort((left, right) => Number(right.status === "active") - Number(left.status === "active") ||
        Date.parse(right.last_seen) - Date.parse(left.last_seen));
  }

  updateAlert(id: string, action: "acknowledge" | "silence" | "unsilence" | "resolve", actor: string, until?: string): AlertRecord | undefined {
    const alert = this.database.alerts[id];
    if (!alert) return undefined;
    const timestamp = this.now().toISOString();
    if (action === "acknowledge") {
      if (alert.status === "resolved") throw new Error("resolved alert cannot be acknowledged");
      alert.status = "acknowledged";
      alert.acknowledged_at = timestamp;
      alert.acknowledged_by = actor;
    } else if (action === "silence") {
      const parsed = Date.parse(until || "");
      if (!Number.isFinite(parsed) || parsed <= this.now().getTime() || parsed > this.now().getTime() + 30 * 24 * 60 * 60 * 1000) {
        throw new Error("silence expiry must be within the next 30 days");
      }
      alert.status = "silenced";
      alert.silenced_until = new Date(parsed).toISOString();
      alert.silenced_by = actor;
    } else if (action === "unsilence") {
      alert.status = "active";
      delete alert.silenced_until;
      delete alert.silenced_by;
    } else {
      alert.status = "resolved";
      alert.resolved_at = timestamp;
      alert.resolution = "manual";
    }
    alert.last_seen = timestamp;
    this.persist();
    return { ...alert };
  }

  summaries(filter: Partial<SnapshotScope> = {}): SnapshotSummary[] {
    return this.list(filter).map((snapshot) => ({
      source_client_uuid: snapshot.source_client_uuid,
      provider: snapshot.provider,
      provider_instance: snapshot.provider_instance,
      generation_id: snapshot.generation_id,
      sequence: snapshot.sequence,
      collected_at: snapshot.collected_at,
      received_at: snapshot.received_at,
      expires_at: snapshot.expires_at,
      stale: snapshot.stale,
      resource_count: snapshot.resources.length,
      relationship_count: snapshot.relationships.length,
      resource_types: countResourceTypes(snapshot.resources),
    }));
  }

  pruneExpired(): number {
    const now = this.now().getTime();
    let removed = 0;
    for (const [key, snapshot] of Object.entries(this.database.snapshots)) {
      if (Date.parse(snapshot.expires_at) + STALE_RETENTION_MS <= now) {
        delete this.database.snapshots[key];
        removed += 1;
      }
    }
    if (removed > 0) {
      this.reconcileAlerts(this.now());
      this.persist();
    }
    return removed;
  }

  private reconcileAlerts(now: Date): boolean {
    const issues = Object.values(this.database.snapshots).flatMap((snapshot) =>
      snapshotHealthIssues(snapshot, now, this.policy),
    );
    const active = new Map(issues.map((issue) => [alertFingerprint(issue), issue]));
    let changed = false;
    for (const [fingerprint, issue] of active) {
      const existing = this.database.alerts[fingerprint];
      if (!existing) {
        this.database.alerts[fingerprint] = {
          ...issue,
          id: fingerprint,
          fingerprint,
          status: "active",
          first_seen: issue.observed_at || now.toISOString(),
          last_seen: now.toISOString(),
          occurrences: 1,
        };
        changed = true;
        continue;
      }
      const reactivated = existing.status === "resolved" && Boolean(existing.condition_cleared_at);
      const silenceExpired = existing.status === "silenced" && Date.parse(existing.silenced_until || "") <= now.getTime();
      if (reactivated || silenceExpired) existing.status = "active";
      existing.last_seen = now.toISOString();
      existing.severity = issue.severity;
      existing.message = issue.message;
      existing.observed_at = issue.observed_at;
      if (reactivated) {
        delete existing.resolved_at;
        delete existing.resolution;
        delete existing.condition_cleared_at;
        existing.occurrences += 1;
      }
      changed = true;
    }
    for (const [fingerprint, alert] of Object.entries(this.database.alerts)) {
      if (active.has(fingerprint)) continue;
      if (alert.status === "resolved") {
        if (!alert.condition_cleared_at) {
          alert.condition_cleared_at = now.toISOString();
          changed = true;
        }
      } else {
        alert.status = "resolved";
        alert.resolved_at = now.toISOString();
        alert.resolution = "automatic";
        alert.condition_cleared_at = now.toISOString();
        alert.last_seen = now.toISOString();
        changed = true;
      }
    }
    if (changed) this.database.alerts = trimAlerts(this.database.alerts);
    return changed;
  }

  private assertScopeCapacity(sourceClientUUID: string): void {
    const keys = Object.keys(this.database.active_generations);
    if (keys.length >= MAX_SCOPES_TOTAL) {
      throw new SnapshotRejectedError("conflict", `snapshot scope limit of ${MAX_SCOPES_TOTAL} reached`);
    }
    const clientScopes = keys.filter((key) => scopeClientUUID(key) === sourceClientUUID).length;
    if (clientScopes >= MAX_SCOPES_PER_CLIENT) {
      throw new SnapshotRejectedError(
        "conflict",
        `client snapshot scope limit of ${MAX_SCOPES_PER_CLIENT} reached`,
      );
    }
  }

  private assertGenerationCapacity(scope: string): void {
    const count = Object.keys(this.database.watermarks[scope] || {}).length;
    if (count >= MAX_GENERATIONS_PER_SCOPE) {
      throw new SnapshotRejectedError(
        "conflict",
        `generation limit of ${MAX_GENERATIONS_PER_SCOPE} reached for this scope`,
      );
    }
  }

  private persist(): void {
    this.store.save(this.database);
  }
}

function snapshotHealthIssues(snapshot: StoredSnapshot, now: Date, policy: HealthPolicy): HealthIssue[] {
  const issues: HealthIssue[] = [];
  const nowMs = now.getTime();
  const receivedMs = Date.parse(snapshot.received_at);
  const expiresMs = Date.parse(snapshot.expires_at);
  const scope = {
    source_client_uuid: snapshot.source_client_uuid,
    provider: snapshot.provider,
    provider_instance: snapshot.provider_instance,
  };
  if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
    const ttlMs = Math.max(0, expiresMs - receivedMs);
    const longMissingAt = receivedMs + ttlMs * 3;
    const longMissing = Number.isFinite(longMissingAt) && longMissingAt <= nowMs;
    issues.push({
      code: longMissing ? "provider_missing" : "snapshot_stale",
      severity: longMissing ? "critical" : "warning",
      ...scope,
      message: longMissing ? "Provider 长期未上报" : "Snapshot 已过期",
      observed_at: snapshot.received_at,
    });
    // Resource state in an expired full snapshot is no longer current. Report
    // the provider outage without duplicating obsolete resource alerts.
    return issues;
  }

  for (const resource of snapshot.resources) {
    const attributes = resource.attributes || {};
    const metrics = resource.metrics || {};
    if (resource.type === "provider.diagnostic") {
      const operation = typeof attributes.operation === "string" ? attributes.operation : resource.name || "collection";
      const message = typeof attributes.message === "string" ? attributes.message : "unknown error";
      issues.push(resourceIssue(scope, resource, "collection_failed", resource.status === "critical" ? "critical" : "warning",
        `采集失败（${operation}）：${message}`, snapshot.collected_at));
    }
    if (resource.type === "proxmox.physical_disk") {
      const rawHealth = attributes.smart_health ?? attributes.health;
      if (typeof rawHealth === "string" && smartHealthFailed(rawHealth)) {
        issues.push(resourceIssue(scope, resource, "smart_failed", "critical",
          `SMART 健康异常：${rawHealth}`, snapshot.collected_at));
      } else if (Number(metrics["smart.critical_warning"]) > 0) {
        issues.push(resourceIssue(scope, resource, "smart_failed", "critical",
          `NVMe Critical Warning：${metrics["smart.critical_warning"]}`, snapshot.collected_at));
      } else if (Number(metrics["smart.media_errors"]) > 0) {
        issues.push(resourceIssue(scope, resource, "smart_warning", "warning",
          `NVMe Media Errors：${metrics["smart.media_errors"]}`, snapshot.collected_at));
      }
      const temperature = Number(metrics["temperature.celsius"]);
      if (Number.isFinite(temperature) && temperature >= 60) {
        issues.push(resourceIssue(scope, resource, "smart_warning", temperature >= 70 ? "critical" : "warning",
          `磁盘温度偏高：${temperature.toFixed(1)}°C`, snapshot.collected_at));
      }
      const remaining = Number(metrics["life.remaining_percent"]);
      if (Number.isFinite(remaining) && remaining <= 20) {
        issues.push(resourceIssue(scope, resource, "smart_warning", remaining <= 10 ? "critical" : "warning",
          `磁盘剩余寿命：${remaining.toFixed(0)}%`, snapshot.collected_at));
      }
    }
    if (resource.type === "proxmox.storage") {
      const used = metrics["capacity.used_bytes"];
      const total = metrics["capacity.total_bytes"];
      if (Number.isFinite(used) && Number.isFinite(total) && total > 0) {
        const percent = used / total * 100;
        if (percent >= 90) {
          issues.push(resourceIssue(scope, resource, "storage_pressure", percent >= 95 ? "critical" : "warning",
            `PVE 存储已使用 ${percent.toFixed(1)}%`, snapshot.collected_at));
        }
      }
    }
    if (resource.type === "docker.swarm.service") {
      const running = metrics["tasks.running"];
      const desired = metrics["tasks.desired"];
      if (Number.isFinite(running) && Number.isFinite(desired) && desired > 0 && running < desired) {
        issues.push(resourceIssue(scope, resource, "swarm_replicas", running === 0 ? "critical" : "warning",
          `Swarm 副本不足：${running}/${desired}`, snapshot.collected_at));
      }
    }
    if (resource.type === "docker.container") {
      const used = metrics["memory.used_bytes"];
      const limit = metrics["memory.limit_bytes"];
      if (Number.isFinite(used) && Number.isFinite(limit) && limit > 0) {
        const percent = used / limit * 100;
        if (percent >= policy.container_memory_warning_percent) {
          issues.push(resourceIssue(scope, resource, "docker_memory_pressure",
            percent >= policy.container_memory_critical_percent ? "critical" : "warning",
            `容器内存已使用 ${percent.toFixed(1)}%（${formatBytes(used)}/${formatBytes(limit)}）`, snapshot.collected_at));
        }
      }
      const health = attributes.health;
      if (typeof health === "string" && /^(unhealthy|failed?|critical)$/i.test(health.trim())) {
        issues.push(resourceIssue(scope, resource, "docker_unhealthy", "critical",
          `容器健康检查异常：${health}`, snapshot.collected_at));
      }
    }
	if (resource.type === "hardware.sensor" || resource.type === "hardware.reliability") {
      const alarm = metrics["alarm.active"];
      const fault = metrics["fault.active"];
      const unhealthy = Number(alarm) > 0 || Number(fault) > 0 || /^(warning|critical|failed|fault)$/i.test(resource.status || "");
      if (unhealthy) {
        const kind = typeof attributes.kind === "string" ? attributes.kind : "sensor";
        const states = [Number(alarm) > 0 && "alarm", Number(fault) > 0 && "fault"].filter(Boolean).join(" + ");
		issues.push(resourceIssue(scope, resource, "hardware_alarm", resource.status === "warning" || resource.status === "stopped" ? "warning" : "critical",
		  `硬件状态异常：${resource.name || kind}${states ? `（${states}）` : ""}`, snapshot.collected_at));
      }
    }
    if (resource.type === "slurm.cluster") {
      const controllerAvailable = attributes.controller_up !== false;
      const queueAvailable = attributes.queue_available !== false;
      const gpuAvailable = attributes.gpu_allocation_available !== false;
      if (!controllerAvailable || !queueAvailable || !gpuAvailable) {
        const unavailable = [!controllerAvailable && "controller", !queueAvailable && "queue", !gpuAvailable && "GPU allocation"].filter(Boolean).join(", ");
        issues.push(resourceIssue(scope, resource, "slurm_unavailable", !controllerAvailable ? "critical" : "warning",
          `Slurm 数据不可用：${unavailable}`, snapshot.collected_at));
      }
    }
  }
  return issues;
}

function resourceIssue(
  scope: Pick<HealthIssue, "source_client_uuid" | "provider" | "provider_instance">,
  resource: StoredSnapshot["resources"][number],
  code: HealthIssue["code"],
  severity: HealthIssue["severity"],
  message: string,
  observedAt: string,
): HealthIssue {
  return {
    code,
    severity,
    ...scope,
    resource_id: resource.id,
    ...(resource.name ? { resource_name: resource.name } : {}),
    message,
    observed_at: observedAt,
  };
}

function smartHealthFailed(value: string): boolean {
  return /^(failed?|bad|failing|critical|faulty|degraded)$/i.test(value.trim());
}

function severityRank(severity: HealthIssue["severity"]): number {
  return severity === "critical" ? 2 : 1;
}

function alertFingerprint(issue: HealthIssue): string {
  return [issue.source_client_uuid, issue.provider, issue.provider_instance, issue.resource_id || "scope", issue.code].join("|");
}

function trimAlerts(alerts: Record<string, AlertRecord>): Record<string, AlertRecord> {
  return Object.fromEntries(Object.entries(alerts)
    .sort(([, left], [, right]) => Date.parse(right.last_seen) - Date.parse(left.last_seen))
    .slice(0, 1000));
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "—";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let size = value; let index = 0;
  while (size >= 1024 && index < units.length - 1) { size /= 1024; index += 1; }
  return `${size.toFixed(index === 0 || size >= 10 ? 0 : 1)} ${units[index]}`;
}

function countResourceTypes(resources: Array<{ type: string }>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const resource of resources) counts[resource.type] = (counts[resource.type] || 0) + 1;
  return counts;
}

export function scopeKey(scope: SnapshotScope): string {
  return JSON.stringify([
    scope.source_client_uuid,
    scope.provider,
    scope.provider_instance,
  ]);
}

function scopeClientUUID(key: string): string | undefined {
  try {
    const decoded = JSON.parse(key);
    return Array.isArray(decoded) && typeof decoded[0] === "string" ? decoded[0] : undefined;
  } catch {
    return undefined;
  }
}

function watermarkFrom(snapshot: StoredSnapshot): SnapshotWatermark {
  return {
    generation_id: snapshot.generation_id,
    snapshot_id: snapshot.snapshot_id,
    sequence: snapshot.sequence,
    accepted_at: snapshot.received_at,
    expires_at: snapshot.expires_at,
  };
}

function normalizeDatabase(database: SnapshotDatabase): SnapshotDatabase {
  if (!database || database.schema_version !== 1 || !database.snapshots) {
    return emptyDatabase();
  }
  database.active_generations ||= {};
  database.watermarks ||= {};
  database.retired_generations ||= {};
  database.alerts ||= {};
  for (const [key, snapshot] of Object.entries(database.snapshots)) {
    if (!snapshot.generation_id) continue;
    database.active_generations[key] ||= snapshot.generation_id;
    database.watermarks[key] ||= {};
    database.watermarks[key][snapshot.generation_id] ||= watermarkFrom(snapshot);
    database.retired_generations[key] ||= {};
  }
  return database;
}

function emptyDatabase(): SnapshotDatabase {
  return {
    schema_version: 1,
    snapshots: {},
    active_generations: {},
    watermarks: {},
    retired_generations: {},
    alerts: {},
  };
}
