import type { ActionRecord, AlertRecord, ApiEnvelope, Binding, Client, HealthSummary, Overview, RuntimeSettings, Snapshot, SnapshotSummary } from "./domain";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...init, credentials: "same-origin", headers: { Accept: "application/json", ...(init.body ? { "Content-Type":"application/json" } : {}), ...init.headers } });
  const text = await response.text();
  let payload: ApiEnvelope<T>;
  try { payload = JSON.parse(text) as ApiEnvelope<T>; }
  catch { throw new Error(`${path} returned a non-JSON response (${response.status})`); }
  if (!response.ok || !payload.ok) throw new Error(payload.error || `Request failed (${response.status})`);
  return payload.data;
}

export const diskyApi = {
  overview: () => request<Overview>("/api/disky/v1/overview"),
  summaries: async () => {
    const collected: SnapshotSummary[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await request<SnapshotSummary[]>(`/api/disky/v1/snapshots?view=summary&limit=100&offset=${offset}`);
      collected.push(...page);
      if (page.length < 100) return collected;
    }
  },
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
  createAction: (value:{action:"start"|"stop"|"restart";client_uuid:string;provider_instance:string;resource_id:string;confirm_resource_id:string}) => request<ActionRecord>("/api/disky/v1/actions", {method:"POST",body:JSON.stringify(value)}),
  clients: () => request<Client[]>("/api/disky/v1/clients"),
};
