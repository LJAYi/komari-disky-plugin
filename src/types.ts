export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export interface ResourceSnapshotInput {
  schema_version: 1;
  generation_id: string;
  mode: "full";
  provider: string;
  provider_instance: string;
  capabilities?: string[];
  snapshot_id: string;
  sequence: number;
  collected_at: string;
  ttl_seconds?: number;
  resources: SnapshotResource[];
  relationships: SnapshotRelationship[];
}

export interface SnapshotResource {
  id: string;
  type: string;
  name?: string;
  status?: string;
  labels?: Record<string, string>;
  attributes?: Record<string, JsonValue>;
  metrics?: Record<string, number>;
}

export interface SnapshotRelationship {
  source: string;
  target: string;
  type: string;
  attributes?: Record<string, JsonValue>;
}

export interface StoredSnapshot extends ResourceSnapshotInput {
  source_client_uuid: string;
  received_at: string;
  expires_at: string;
}

export interface SnapshotScope {
  source_client_uuid: string;
  provider: string;
  provider_instance: string;
}

export interface SnapshotDatabase {
  schema_version: 1;
  snapshots: Record<string, StoredSnapshot>;
  active_generations: Record<string, string>;
  watermarks: Record<string, Record<string, SnapshotWatermark>>;
  retired_generations: Record<string, Record<string, string>>;
  alerts: Record<string, AlertRecord>;
}

export interface SnapshotWatermark {
  generation_id: string;
  snapshot_id: string;
  sequence: number;
  accepted_at: string;
  expires_at: string;
}

export interface SnapshotOverview {
  clients: number;
  providers: number;
  snapshots: number;
  resources: number;
  relationships: number;
  stale: number;
  generated_at: string;
}

export type HealthSeverity = "warning" | "critical";

export interface HealthIssue {
  code: "snapshot_stale" | "provider_missing" | "smart_failed" | "storage_pressure" | "swarm_replicas" |
    "docker_memory_pressure" | "docker_unhealthy" | "hardware_alarm" | "collection_failed" |
    "smart_warning" | "slurm_unavailable";
  severity: HealthSeverity;
  source_client_uuid: string;
  provider: string;
  provider_instance: string;
  resource_id?: string;
  resource_name?: string;
  message: string;
  observed_at: string;
}

export interface AlertRecord extends HealthIssue {
  id: string;
  fingerprint: string;
  status: "active" | "acknowledged" | "silenced" | "resolved";
  first_seen: string;
  last_seen: string;
  resolved_at?: string;
  occurrences: number;
  acknowledged_at?: string;
  acknowledged_by?: string;
  silenced_until?: string;
  silenced_by?: string;
  resolution?: "automatic" | "manual";
  condition_cleared_at?: string;
}

export interface HealthPolicy {
  container_memory_warning_percent: number;
  container_memory_critical_percent: number;
}

export interface HealthSummary {
  status: "healthy" | "warning" | "critical";
  warning: number;
  critical: number;
  issues: HealthIssue[];
  generated_at: string;
}

export interface SnapshotSummary {
  source_client_uuid: string;
  provider: string;
  provider_instance: string;
  generation_id: string;
  sequence: number;
  collected_at: string;
  received_at: string;
  expires_at: string;
  stale: boolean;
  resource_count: number;
  relationship_count: number;
  resource_types: Record<string, number>;
}

export type ApplyResult =
  | { status: "accepted"; snapshot: StoredSnapshot }
  | { status: "duplicate"; watermark: SnapshotWatermark };

export interface SnapshotStore {
  load(): SnapshotDatabase;
  save(database: SnapshotDatabase): void;
}

export interface DiskyRuntimeSettings {
  default_ttl_seconds: number;
  patrol_enabled: boolean;
  container_actions_enabled: boolean;
  container_memory_warning_percent: number;
  container_memory_critical_percent: number;
}

export interface ResourceBinding {
  id: string;
  source_client_uuid: string;
  provider: string;
  provider_instance: string;
  resource_id: string;
  target_client_uuid: string;
  created_at: string;
  updated_at: string;
}

export interface ActionAuditRecord {
  id: string;
  requested_at: string;
  requested_by: string;
  action: "start" | "stop" | "restart";
  source_client_uuid: string;
  provider: "docker";
  provider_instance: string;
  resource_id: string;
  resource_name: string;
  target_id: string;
  status: "submitting" | "submitted" | "failed";
  task_id?: string;
  error?: string;
}
