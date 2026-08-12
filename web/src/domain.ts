export type NavigationKey = "overview" | "storage" | "network" | "proxmox" | "docker" | "wsl" | "gpu" | "slurm";

export interface Overview {
  clients: number;
  providers: number;
  snapshots: number;
  resources: number;
  relationships: number;
  stale: number;
  generated_at: string;
}

export interface ApiEnvelope<T> { ok: boolean; data: T; error?: string }

export interface Resource { id: string; type: string; name?: string; status?: string; labels?: Record<string,string>; attributes?: Record<string,unknown>; metrics?: Record<string,number> }
export interface Relationship { source:string; target:string; type:string; attributes?:Record<string,unknown> }
export interface Snapshot { source_client_uuid:string; provider:string; provider_instance:string; collected_at:string; received_at:string; expires_at:string; stale:boolean; resources:Resource[]; relationships:Relationship[] }
export interface SnapshotSummary extends Omit<Snapshot,"resources"|"relationships"> { generation_id:string; sequence:number; resource_count:number; relationship_count:number; resource_types:Record<string,number> }
export interface Client { uuid:string; name?:string; [key:string]:unknown }
export interface HealthIssue { code:string; severity:"warning"|"critical"; source_client_uuid:string; provider:string; provider_instance:string; resource_id?:string; resource_name?:string; message:string; observed_at:string }
export interface HealthSummary { status:"healthy"|"warning"|"critical"; warning:number; critical:number; issues:HealthIssue[]; generated_at:string }
export interface Binding { id:string; source_client_uuid:string; provider:string; provider_instance:string; resource_id:string; target_client_uuid:string; created_at:string; updated_at:string }
export interface RuntimeSettings { default_ttl_seconds:number; patrol_enabled:boolean; container_actions_enabled:boolean; container_memory_warning_percent:number; container_memory_critical_percent:number }
export interface AlertRecord extends HealthIssue { id:string; fingerprint:string; status:"active"|"acknowledged"|"silenced"|"resolved"; first_seen:string; last_seen:string; resolved_at?:string; occurrences:number; silenced_until?:string }
export interface ActionRecord { id?:string; task_id?:string; requested_at:string; requested_by?:string; resource_name?:string; resource_id:string; action:string; status:string; error?:string }
