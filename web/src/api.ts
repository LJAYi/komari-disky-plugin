import type { ActionRecord, AlertRecord, ApiEnvelope, Binding, Client, HealthSummary, Overview, RuntimeSettings, Snapshot, SnapshotSummary } from "./domain";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...init, credentials: "same-origin", headers: { Accept: "application/json", ...(init.body ? { "Content-Type":"application/json" } : {}), ...init.headers } });
  const payload = await response.json() as ApiEnvelope<T>;
  if (!response.ok || !payload.ok) throw new Error(payload.error || `Request failed (${response.status})`);
  return payload.data;
}

export const diskyApi = {
  overview: () => request<Overview>("/api/disky/v1/overview"),
  clients: () => request<Client[]>("/api/nodes"),
  summaries: () => request<SnapshotSummary[]>("/api/disky/v1/snapshots?view=summary&limit=100&offset=0"),
  snapshot: (summary: SnapshotSummary) => request<Snapshot>(`/api/disky/v1/snapshots?${new URLSearchParams({ view:"full", client_uuid:summary.source_client_uuid, provider:summary.provider, provider_instance:summary.provider_instance })}`),
  health: () => request<HealthSummary>("/api/disky/v1/health"),
  bindings: () => request<Binding[]>("/api/disky/v1/bindings"),
  createBinding: (value: Omit<Binding,"id"|"created_at"|"updated_at">) => request<Binding>("/api/disky/v1/bindings", {method:"POST",body:JSON.stringify(value)}),
  deleteBinding: (id:string) => request<void>(`/api/disky/v1/bindings?${new URLSearchParams({id})}`, {method:"DELETE"}),
  settings: () => request<RuntimeSettings>("/api/disky/v1/settings"),
  updateSettings: (value: Partial<RuntimeSettings>) => request<RuntimeSettings>("/api/disky/v1/settings", { method:"PUT", body:JSON.stringify(value) }),
  alerts: () => request<AlertRecord[]>("/api/disky/v1/alerts"),
  updateAlert: (id:string,action:string,until?:string) => request<AlertRecord>("/api/disky/v1/alerts", { method:"PATCH", body:JSON.stringify({id,action,...(until?{until}:{})}) }),
  actions: () => request<ActionRecord[]>("/api/disky/v1/actions"),
};
