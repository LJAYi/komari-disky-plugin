import type { ApiEnvelope, Overview } from "./domain";

async function request<T>(path: string): Promise<T> {
  const response = await fetch(path, { credentials: "same-origin", headers: { Accept: "application/json" } });
  const payload = await response.json() as ApiEnvelope<T>;
  if (!response.ok || !payload.ok) throw new Error(payload.error || `Request failed (${response.status})`);
  return payload.data;
}

export const diskyApi = {
  overview: () => request<Overview>("/api/disky/v1/overview"),
};
