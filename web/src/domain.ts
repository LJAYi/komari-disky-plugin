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
