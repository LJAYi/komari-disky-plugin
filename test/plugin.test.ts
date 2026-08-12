import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PluginRequest, PluginResponse } from "@komari-monitor/plugin-sdk";
import { validSnapshot } from "./helpers";

const runtime = vi.hoisted(() => ({
  definition: undefined as { load?: () => unknown | Promise<unknown> } | undefined,
  routes: new Map<string, (request: PluginRequest, response: PluginResponse) => unknown>(),
  call: vi.fn(),
  config: { default_ttl_seconds: 300 } as Record<string, unknown>,
}));

vi.mock("@komari-monitor/plugin-sdk", () => ({
  definePlugin(definition: { load?: () => unknown | Promise<unknown> }) {
    runtime.definition = definition;
    return definition;
  },
  jsonResponse(response: PluginResponse, value: unknown, statusCode = 200) {
    response.statusCode = statusCode;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify(value));
    return response;
  },
  server: {
    route(method: string, path: string, handler: (request: PluginRequest, response: PluginResponse) => unknown) {
      runtime.routes.set(`${method} ${path}`, handler);
    },
    registerRPC() {},
    cron() {},
    async getConfig() { return runtime.config; },
    call: runtime.call,
  },
}));

const storageDirectory = mkdtempSync(join(tmpdir(), "komari-disky-plugin-route-"));
(globalThis as Record<string, unknown>).__storageDir__ = storageDirectory;

beforeAll(async () => {
  await import("../src/plugin");
  await runtime.definition?.load?.();
});

afterAll(() => {
  rmSync(storageDirectory, { recursive: true, force: true });
});

describe("snapshot HTTP route", () => {
  it("requires an authenticated agent", async () => {
    const response = await post(validSnapshot(), {});
    expect(response.statusCode).toBe(401);
  });

  it("rejects non-identity Content-Encoding", async () => {
    const response = await post(validSnapshot(), agentContext("client-encoding"), {
      "content-encoding": "gzip",
    });
    expect(response.statusCode).toBe(415);
  });

  it("returns 422 for schema and reference errors", async () => {
    const schema = await post(validSnapshot({ mode: "delta" }), agentContext("client-schema"));
    expect(schema.statusCode).toBe(422);
    const reference = await post(validSnapshot({
      provider_instance: "reference",
      relationships: [{
        source: "docker:container:web",
        target: "docker:container:missing",
        type: "contains",
      }],
    }), agentContext("client-reference"));
    expect(reference.statusCode).toBe(422);
  });

  it("returns 201 for acceptance and 200 for an idempotent retry", async () => {
    const body = validSnapshot({ provider_instance: "accepted" });
    expect((await post(body, agentContext("client-accepted"))).statusCode).toBe(201);
    expect((await post(body, agentContext("client-accepted"))).statusCode).toBe(200);
  });

  it("returns 409 for stale and retired generations", async () => {
    const context = agentContext("client-conflict");
    await post(validSnapshot({ provider_instance: "conflict" }), context);
    await post(validSnapshot({
      provider_instance: "conflict",
      snapshot_id: "second",
      sequence: 2,
    }), context);
    const stale = await post(validSnapshot({
      provider_instance: "conflict",
      snapshot_id: "late",
      sequence: 1,
    }), context);
    expect(stale.statusCode).toBe(409);
    expect(JSON.parse(stale.body).status).toBe("stale");

    await post(validSnapshot({
      provider_instance: "conflict",
      generation_id: "0198cd80-2dc0-7000-8000-000000000002",
      snapshot_id: "new-generation",
      sequence: 1,
    }), context);
    const retired = await post(validSnapshot({
      provider_instance: "conflict",
      generation_id: "0198cd80-2dc0-7000-8000-000000000001",
      snapshot_id: "retired-generation",
      sequence: 3,
    }), context);
    expect(retired.statusCode).toBe(409);
    expect(JSON.parse(retired.body).status).toBe("retired");
  });

  it("keeps summaries paginated and requires an exact scope for full resources", async () => {
    const context = agentContext("client-query");
    await post(validSnapshot({ provider_instance: "query" }), context);

    const anonymous = await getSnapshots({ view: "summary" }, {});
    expect(anonymous.statusCode).toBe(401);

    const summary = await getSnapshots(
      { view: "summary", provider: "docker", limit: "1", offset: "0" },
      adminContext(),
    );
    expect(summary.statusCode).toBe(200);
    const summaryBody = JSON.parse(summary.body);
    expect(summaryBody.data).toHaveLength(1);
    expect(summaryBody.data[0].resource_types).toEqual({ "docker.container": 1 });
    expect(summaryBody.data[0].resources).toBeUndefined();

    const unsafeFull = await getSnapshots({ view: "full" }, adminContext());
    expect(unsafeFull.statusCode).toBe(400);
    const full = await getSnapshots({
      view: "full",
      client_uuid: "client-query",
      provider: "docker",
      provider_instance: "query",
    }, adminContext());
    expect(full.statusCode).toBe(200);
    expect(JSON.parse(full.body).data.resources).toHaveLength(1);
  });
});

describe("client status HTTP route", () => {
  it("requires an administrator", async () => {
    const response = await getClientStatus("client-a", {});
    expect(response.statusCode).toBe(401);
  });

  it("returns the selected latest statuses through the system RPC", async () => {
    runtime.call.mockResolvedValueOnce({ "client-a": { cpu: 12.5, online: true } });
    const response = await getClientStatus("client-a,client-b", adminContext());
    expect(response.statusCode).toBe(200);
    expect(runtime.call).toHaveBeenCalledWith("common:getNodesLatestStatus", { uuids: ["client-a", "client-b"] });
    expect(JSON.parse(response.body).data["client-a"].cpu).toBe(12.5);
  });

  it("normalizes Komari 1.4 Go field names for the public page", async () => {
    runtime.call.mockResolvedValueOnce({
      "client-a": {
        Client: "client-a",
        Cpu: 12.5,
        Ram: 1024,
        RamTotal: 4096,
        Disk: 2048,
        DiskTotal: 8192,
        Uptime: 3600,
        Temp: 48,
        Online: true,
      },
    });
    const response = await getClientStatus("client-a", adminContext());
    const latest = JSON.parse(response.body).data["client-a"];
    expect(latest).toMatchObject({
      client: "client-a",
      cpu: 12.5,
      ram: 1024,
      ram_total: 4096,
      disk: 2048,
      disk_total: 8192,
      uptime: 3600,
      temp: 48,
      online: true,
    });
  });

  it("preserves canonical JSON fields when both shapes are present", async () => {
    runtime.call.mockResolvedValueOnce({
      "client-a": { Cpu: 99, cpu: 12.5, RamTotal: 4096, ram_total: 2048 },
    });
    const response = await getClientStatus("client-a", adminContext());
    expect(JSON.parse(response.body).data["client-a"]).toMatchObject({ cpu: 12.5, ram_total: 2048 });
  });
});

describe("health summary HTTP route", () => {
  it("is restricted to administrators", async () => {
    expect((await getHealth({})).statusCode).toBe(401);
    const response = await getHealth(adminContext());
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body).data).toMatchObject({ status: expect.any(String) });
  });
});

describe("operations HTTP routes", () => {
  it("registers admin-only alerts, patrol, actions, and settings routes", async () => {
    for (const path of ["alerts", "actions", "patrol", "settings", "bindings"]) {
      expect((await route("GET", `/api/disky/v1/${path}`, {}, {})).statusCode).toBe(401);
    }
    expect((await route("GET", "/api/disky/v1/alerts", {}, adminContext())).statusCode).toBe(200);
    expect((await route("GET", "/api/disky/v1/patrol", {}, adminContext())).statusCode).toBe(200);
    expect((await route("GET", "/api/disky/v1/settings", {}, adminContext())).statusCode).toBe(200);
    const ordinaryUser = { principal: { type: "user" as const, user_uuid: "viewer", roles: ["user"] } };
    const ordinaryKey = { principal: { type: "api_key" as const, roles: ["api"] } };
    expect((await route("GET", "/api/disky/v1/settings", {}, ordinaryUser)).statusCode).toBe(401);
    expect((await route("GET", "/api/disky/v1/settings", {}, ordinaryKey)).statusCode).toBe(401);
  });

  it("persists settings and resource bindings through admin-only APIs", async () => {
    const settings = await route("PUT", "/api/disky/v1/settings", { patrol_enabled: false, container_memory_warning_percent: 75, container_memory_critical_percent: 90 }, adminContext());
    expect(settings.statusCode).toBe(200);
    expect(JSON.parse(settings.body).data).toMatchObject({ patrol_enabled: false, container_memory_warning_percent: 75 });

    await post(validSnapshot({
      provider: "proxmox", provider_instance: "site-a", snapshot_id: "binding-source",
      resources: [{ id: "proxmox.qemu:105", type: "proxmox.qemu", name: "guest-105", attributes: {}, metrics: {}, labels: {} }],
    }), agentContext("pve-client"));
    runtime.call.mockResolvedValueOnce([{ uuid: "guest-client", name: "Guest" }]);
    const binding = await route("POST", "/api/disky/v1/bindings", {
      source_client_uuid: "pve-client", provider: "proxmox", provider_instance: "site-a",
      resource_id: "proxmox.qemu:105", target_client_uuid: "guest-client",
    }, adminContext());
    expect(binding.statusCode).toBe(201);
    const created = JSON.parse(binding.body).data;
    const list = await route("GET", "/api/disky/v1/bindings", {}, adminContext());
    expect(JSON.parse(list.body).data).toContainEqual(created);
    expect((await route("DELETE", "/api/disky/v1/bindings", {}, adminContext(), { id: created.id })).statusCode).toBe(200);

    runtime.call.mockResolvedValueOnce([{ uuid: "another-client" }]);
    const missingTarget = await route("POST", "/api/disky/v1/bindings", {
      source_client_uuid: "pve-client", provider: "proxmox", provider_instance: "site-a",
      resource_id: "proxmox.qemu:105", target_client_uuid: "guest-client",
    }, adminContext());
    expect(missingTarget.statusCode).toBe(404);

    await route("PUT", "/api/disky/v1/settings", { patrol_enabled: true, container_memory_warning_percent: 85, container_memory_critical_percent: 95 }, adminContext());
  });

  it("supports acknowledgement, silence, and manual alert resolution", async () => {
    await post(validSnapshot({
      provider_instance: "alert-life", snapshot_id: "alert-life",
      resources: [{ id: "docker:container:bad", type: "docker.container", name: "bad", status: "running", attributes: { health: "unhealthy" }, metrics: {}, labels: {} }],
    }), agentContext("client-alert-life"));
    const listed = await route("GET", "/api/disky/v1/alerts", {}, adminContext());
    const alert = JSON.parse(listed.body).data.find((item: { resource_id?: string }) => item.resource_id === "docker:container:bad");
    expect(alert).toBeTruthy();
    const acknowledged = await route("PATCH", "/api/disky/v1/alerts", { id: alert.id, action: "acknowledge" }, adminContext());
    expect(JSON.parse(acknowledged.body).data.status).toBe("acknowledged");
    const silenced = await route("PATCH", "/api/disky/v1/alerts", { id: alert.id, action: "silence", until: new Date(Date.now() + 60_000).toISOString() }, adminContext());
    expect(JSON.parse(silenced.body).data.status).toBe("silenced");
    const resolved = await route("PATCH", "/api/disky/v1/alerts", { id: alert.id, action: "resolve" }, adminContext());
    expect(JSON.parse(resolved.body).data).toMatchObject({ status: "resolved", resolution: "manual" });
  });

  it("keeps container actions disabled by default", async () => {
    const response = await route("POST", "/api/disky/v1/actions", {
      action: "restart", client_uuid: "client-actions", provider_instance: "actions", resource_id: "docker:container:web", confirm_resource_id: "docker:container:web",
    }, adminContext());
    expect(response.statusCode).toBe(403);
  });

  it("submits only a validated fixed Docker command to the selected client", async () => {
    await route("PUT", "/api/disky/v1/settings", { container_actions_enabled: true }, adminContext());
    await post(validSnapshot({
      provider_instance: "actions",
      resources: [{
        id: "docker:container:web", type: "docker.container", name: "web", status: "running",
        attributes: { image: "nginx:stable", container_id: "0123456789abcdef0123456789abcdef" }, metrics: {}, labels: {},
      }],
    }), agentContext("client-actions"));
    runtime.call.mockResolvedValueOnce({ task_id: "task-disky" });
    const response = await route("POST", "/api/disky/v1/actions", {
      action: "restart", client_uuid: "client-actions", provider_instance: "actions", resource_id: "docker:container:web", confirm_resource_id: "docker:container:web",
    }, adminContext());
    expect(response.statusCode).toBe(202);
    expect(JSON.parse(response.body).data).toMatchObject({ status: "submitted", requested_by: "admin", task_id: "task-disky" });
    expect(runtime.call).toHaveBeenCalledWith("admin:exec", {
      clients: ["client-actions"],
      command: expect.stringMatching(/^# disky-action-v1 [A-Za-z0-9_-]+\ndocker restart -- 0123456789abcdef0123456789abcdef$/),
    });
    await route("PUT", "/api/disky/v1/settings", { container_actions_enabled: false }, adminContext());
  });

  it("rejects unsafe container identifiers before calling Komari exec", async () => {
    await route("PUT", "/api/disky/v1/settings", { container_actions_enabled: true }, adminContext());
    const accepted = await post(validSnapshot({
      provider_instance: "unsafe-actions", snapshot_id: "unsafe-actions",
      resources: [{ id: "docker:container:unsafe", type: "docker.container", name: "unsafe", status: "running", attributes: { container_id: "abc; shutdown" }, metrics: {}, labels: {} }],
    }), agentContext("client-unsafe-actions"));
    expect(accepted.statusCode).toBe(201);
    runtime.call.mockClear();
    const response = await route("POST", "/api/disky/v1/actions", {
      action: "stop", client_uuid: "client-unsafe-actions", provider_instance: "unsafe-actions", resource_id: "docker:container:unsafe", confirm_resource_id: "docker:container:unsafe",
    }, adminContext());
    expect(response.statusCode).toBe(422);
    expect(runtime.call).not.toHaveBeenCalled();
    await route("PUT", "/api/disky/v1/settings", { container_actions_enabled: false }, adminContext());
  });

  it("requires an exact resource confirmation before submitting an action", async () => {
    await route("PUT", "/api/disky/v1/settings", { container_actions_enabled: true }, adminContext());
    const response = await route("POST", "/api/disky/v1/actions", { action:"restart", client_uuid:"client-actions", provider_instance:"actions", resource_id:"docker:container:web", confirm_resource_id:"docker:container:other" }, adminContext());
    expect(response.statusCode).toBe(409);
    await route("PUT", "/api/disky/v1/settings", { container_actions_enabled: false }, adminContext());
  });
});

function agentContext(clientUUID: string): PluginRequest["context"] {
  return {
    principal: { type: "agent", client_uuid: clientUUID, roles: ["client"] },
    client_uuid: clientUUID,
  };
}

function adminContext(): PluginRequest["context"] {
  return { principal: { type: "user", user_uuid: "admin", roles: ["admin"] } };
}

async function post(
  body: Record<string, unknown>,
  context: PluginRequest["context"],
  headers: Record<string, string> = {},
): Promise<ResponseCapture> {
  const handler = runtime.routes.get("POST /api/disky/v1/snapshots");
  if (!handler) throw new Error("snapshot route was not registered");
  const response = new ResponseCapture();
  await handler({
    method: "POST",
    url: "/api/disky/v1/snapshots",
    headers,
    query: {},
    body: JSON.stringify(body),
    context,
  }, response);
  return response;
}

async function getSnapshots(
  query: Record<string, string>,
  context: PluginRequest["context"],
): Promise<ResponseCapture> {
  const handler = runtime.routes.get("GET /api/disky/v1/snapshots");
  if (!handler) throw new Error("snapshot query route was not registered");
  const response = new ResponseCapture();
  await handler({
    method: "GET",
    url: "/api/disky/v1/snapshots",
    headers: {},
    query,
    body: "",
    context,
  }, response);
  return response;
}

async function getClientStatus(
  uuids: string,
  context: PluginRequest["context"],
): Promise<ResponseCapture> {
  const handler = runtime.routes.get("GET /api/disky/v1/client-status");
  if (!handler) throw new Error("client status route was not registered");
  const response = new ResponseCapture();
  await handler({
    method: "GET",
    url: "/api/disky/v1/client-status",
    headers: {},
    query: { uuids },
    body: "",
    context,
  }, response);
  return response;
}

async function getHealth(context: PluginRequest["context"]): Promise<ResponseCapture> {
  const handler = runtime.routes.get("GET /api/disky/v1/health");
  if (!handler) throw new Error("health route was not registered");
  const response = new ResponseCapture();
  await handler({
    method: "GET",
    url: "/api/disky/v1/health",
    headers: {},
    query: {},
    body: "",
    context,
  }, response);
  return response;
}

async function route(
  method: string,
  path: string,
  body: Record<string, unknown>,
  context: PluginRequest["context"],
  query: Record<string, string> = {},
): Promise<ResponseCapture> {
  const handler = runtime.routes.get(`${method} ${path}`);
  if (!handler) throw new Error(`${method} ${path} route was not registered`);
  const response = new ResponseCapture();
  await handler({ method, url: path, headers: {}, query, body: new Set(["POST", "PUT", "PATCH"]).has(method) ? JSON.stringify(body) : "", context }, response);
  return response;
}

class ResponseCapture implements PluginResponse {
  statusCode = 200;
  streaming = false;
  body = "";
  private headers: Record<string, string | string[]> = {};

  setHeader(name: string, value: string | string[]): this {
    this.headers[name.toLowerCase()] = value;
    return this;
  }

  getHeader(name: string): string | string[] | undefined {
    return this.headers[name.toLowerCase()];
  }

  removeHeader(name: string): void {
    delete this.headers[name.toLowerCase()];
  }

  write(data: string | Uint8Array): boolean {
    this.body += typeof data === "string" ? data : new TextDecoder().decode(data);
    return true;
  }

  end(data = ""): this {
    this.body += data;
    return this;
  }

  isAborted(): boolean {
    return false;
  }
}
