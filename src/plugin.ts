import {
  definePlugin,
  jsonResponse,
  server,
  type PluginRequest,
  type PluginResponse,
} from "@komari-monitor/plugin-sdk";
import { SnapshotRegistry, SnapshotRejectedError } from "./registry";
import { ResourceHistoryStore } from "./history";
import { JsonFileSnapshotStore } from "./storage";
import { LIMITS, parseSnapshotInput, ValidationError } from "./validation";
import { ControlRegistry } from "./control-registry";
import { JsonFileControlStore } from "./control-store";
import { BackupManager } from "./backup";

let registry: SnapshotRegistry;
let history: ResourceHistoryStore;
let controls: ControlRegistry;
let backups: BackupManager;
const DISKY_ACTION_PREFIX = "# disky-action-v1 ";
const MAX_SNAPSHOT_BODY_BYTES = 4 * 1024 * 1024;

definePlugin({
  async load() {
    controls = new ControlRegistry(new JsonFileControlStore(__storageDir__));
    backups = new BackupManager(__storageDir__);
    const settings = await configuredSettings();
    registry = new SnapshotRegistry(new JsonFileSnapshotStore(__storageDir__), undefined, {
      container_memory_warning_percent: settings.container_memory_warning_percent,
      container_memory_critical_percent: settings.container_memory_critical_percent,
    });
    history = new ResourceHistoryStore(__storageDir__);

    server.route("POST", "/api/disky/v1/snapshots", receiveSnapshot);
    server.route("GET", "/api/disky/v1/snapshots", listSnapshots);
    server.route("GET", "/api/disky/v1/client-status", clientStatus);
    server.route("GET", "/api/disky/v1/history", resourceHistory);
    server.route("GET", "/api/disky/v1/health", healthSummary);
    server.route("GET", "/api/disky/v1/alerts", listAlerts);
    server.route("PATCH", "/api/disky/v1/alerts", updateAlert);
    server.route("GET", "/api/disky/v1/actions", listActions);
    server.route("POST", "/api/disky/v1/actions", createAction);
    server.route("GET", "/api/disky/v1/patrol", patrolSummary);
    server.route("POST", "/api/disky/v1/patrol", patrolSummary);
    server.route("GET", "/api/disky/v1/settings", pluginSettings);
    server.route("PUT", "/api/disky/v1/settings", updatePluginSettings);
    server.route("GET", "/api/disky/v1/bindings", listBindings);
    server.route("POST", "/api/disky/v1/bindings", createBinding);
    server.route("DELETE", "/api/disky/v1/bindings", deleteBinding);
    server.route("GET", "/api/disky/v1/backup", createBackup);
    server.route("POST", "/api/disky/v1/restore", restoreBackup);
    server.route("GET", "/api/disky/v1/clients", listClients);
    server.route("GET", "/api/disky/v1/overview", (_request, response) => {
      noStore(response);
      jsonResponse(response, { ok: true, data: registry.overview() });
    });

    // Komari 1.4 plugin RPC handlers do not receive caller identity. Keep this
    // method deliberately limited to the same non-sensitive aggregate overview
    // exposed on the public page.
    server.registerRPC("plugin:disky.getOverview", () => registry.overview());

    server.cron("* * * * *", () => {
      const removed = registry.pruneExpired();
      if (removed > 0) console.log(`disky: pruned ${removed} expired snapshot(s)`);
    });
  },
});

function createBackup(request: PluginRequest, response: PluginResponse): void {
  noStore(response);
  if (!isAdmin(request)) return void jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
  jsonResponse(response, { ok: true, data: backups.create() });
}

async function restoreBackup(request: PluginRequest, response: PluginResponse): Promise<void> {
  noStore(response);
  if (!isAdmin(request)) return void jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
  try {
    backups.restore(JSON.parse(request.body || "{}"), validateRestoredStores);
    controls = new ControlRegistry(new JsonFileControlStore(__storageDir__));
    const settings = await configuredSettings();
    registry = new SnapshotRegistry(new JsonFileSnapshotStore(__storageDir__), undefined, {
      container_memory_warning_percent: settings.container_memory_warning_percent,
      container_memory_critical_percent: settings.container_memory_critical_percent,
    });
    history = new ResourceHistoryStore(__storageDir__);
    jsonResponse(response, { ok: true, restored_at: new Date().toISOString() });
  } catch (error) {
    jsonResponse(response, { ok: false, error: errorMessage(error) }, error instanceof SyntaxError ? 400 : 422);
  }
}

function validateRestoredStores(directory: string): void {
  const candidateControls = new ControlRegistry(new JsonFileControlStore(directory));
  const candidateSettings = candidateControls.settings();
  new SnapshotRegistry(new JsonFileSnapshotStore(directory), undefined, {
    container_memory_warning_percent: candidateSettings.container_memory_warning_percent,
    container_memory_critical_percent: candidateSettings.container_memory_critical_percent,
  });
  new ResourceHistoryStore(directory);
}

function listBindings(request: PluginRequest, response: PluginResponse): void {
  noStore(response);
  if (!isAdmin(request)) return void jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
  jsonResponse(response, { ok: true, data: controls.bindings() });
}

async function createBinding(request: PluginRequest, response: PluginResponse): Promise<void> {
  noStore(response);
  if (!isAdmin(request)) return void jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
  try {
    const input = JSON.parse(request.body || "{}") as Record<string, unknown>;
    const source = registry.list({
      source_client_uuid: typeof input.source_client_uuid === "string" ? input.source_client_uuid : "",
      provider: typeof input.provider === "string" ? input.provider : "",
      provider_instance: typeof input.provider_instance === "string" ? input.provider_instance : "",
    })[0];
    if (!source?.resources.some((resource) => resource.id === input.resource_id)) {
      return void jsonResponse(response, { ok: false, error: "binding source resource not found" }, 404);
    }
    const clients = normalizeClients(await server.call<unknown>("admin:listClients"));
    if (!clients.some((client) => client.uuid === input.target_client_uuid)) {
      return void jsonResponse(response, { ok: false, error: "binding target client not found" }, 404);
    }
    jsonResponse(response, { ok: true, data: controls.bind(input) }, 201);
  } catch (error) {
    jsonResponse(response, { ok: false, error: errorMessage(error) }, error instanceof SyntaxError ? 400 : 422);
  }
}

function deleteBinding(request: PluginRequest, response: PluginResponse): void {
  noStore(response);
  if (!isAdmin(request)) return void jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
  const id = optionalIdentifierQuery(request.query.id);
  if (!id) return void jsonResponse(response, { ok: false, error: "valid binding id required" }, 400);
  if (!controls.remove(id)) return void jsonResponse(response, { ok: false, error: "binding not found" }, 404);
  jsonResponse(response, { ok: true });
}

async function receiveSnapshot(request: PluginRequest, response: PluginResponse): Promise<void> {
  noStore(response);
  const clientUUID = agentClientUUID(request);
  if (!clientUUID) {
    jsonResponse(response, { ok: false, error: "agent authentication required" }, 401);
    return;
  }
  if (Buffer.byteLength(request.body || "", "utf8") > MAX_SNAPSHOT_BODY_BYTES) {
    jsonResponse(response, { ok: false, error: "snapshot body exceeds 4 MiB" }, 413);
    return;
  }

  const contentEncoding = headerValue(request, "content-encoding").trim().toLowerCase();
  if (contentEncoding && contentEncoding !== "identity") {
    jsonResponse(response, { ok: false, error: "Content-Encoding is not supported" }, 415);
    return;
  }

  try {
    const input = parseSnapshotInput(JSON.parse(request.body || "{}"));
    const defaultTTL = await configuredDefaultTTL();
    const result = registry.apply(clientUUID, input, defaultTTL);
    if (result.status === "accepted") history.record(result.snapshot);
    const statusCode = result.status === "accepted" ? 201 : 200;
    const state = result.status === "accepted"
      ? {
          snapshot_id: result.snapshot.snapshot_id,
          sequence: result.snapshot.sequence,
          expires_at: result.snapshot.expires_at,
        }
      : {
          snapshot_id: result.watermark.snapshot_id,
          sequence: result.watermark.sequence,
          expires_at: result.watermark.expires_at,
        };
    jsonResponse(response, {
      ok: true,
      status: result.status,
      source_client_uuid: clientUUID,
      ...state,
    }, statusCode);
  } catch (error) {
    if (error instanceof SyntaxError) {
      jsonResponse(response, { ok: false, error: errorMessage(error) }, 400);
      return;
    }
    if (error instanceof ValidationError) {
      jsonResponse(response, { ok: false, error: error.message }, 422);
      return;
    }
    if (error instanceof SnapshotRejectedError) {
      jsonResponse(response, { ok: false, status: error.reason, error: error.message }, 409);
      return;
    }
    console.error(`disky: snapshot ingest failed: ${errorMessage(error)}`);
    jsonResponse(response, { ok: false, error: "snapshot ingest failed" }, 500);
  }
}

async function listClients(request: PluginRequest, response: PluginResponse): Promise<void> {
  noStore(response);
  if (!isAdmin(request)) return void jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
  try {
    const clients = normalizeClients(await server.call<unknown>("admin:listClients"));
    jsonResponse(response, { ok: true, data: clients.map((client) => ({ uuid: client.uuid, name: client.name })) });
  } catch (error) {
    jsonResponse(response, { ok: false, error: errorMessage(error) }, 502);
  }
}

function normalizeClients(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item));
  if (value && typeof value === "object") return Object.values(value).filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item));
  return [];
}

function resourceHistory(request: PluginRequest, response: PluginResponse): void {
  noStore(response);
  if (!isAdmin(request)) {
    jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
    return;
  }
  const clientUUID = optionalIdentifierQuery(request.query.client_uuid);
  const provider = optionalIdentifierQuery(request.query.provider);
  const providerInstance = optionalIdentifierQuery(request.query.provider_instance);
  const range = request.query.range || "1h";
  const ranges: Record<string, number> = { "1h": 1, "12h": 12, "24h": 24, "7d": 168 };
  if (!clientUUID || !provider || !providerInstance || !ranges[range]) {
    jsonResponse(response, { ok: false, error: "invalid history query" }, 400);
    return;
  }
  const since = new Date(Date.now() - ranges[range] * 60 * 60 * 1000);
  jsonResponse(response, { ok: true, data: history.query(clientUUID, provider, providerInstance, since), range });
}

function listAlerts(request: PluginRequest, response: PluginResponse): void {
  noStore(response);
  if (!isAdmin(request)) {
    jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
    return;
  }
  const alerts = registry.alerts();
  jsonResponse(response, {
    ok: true,
    data: alerts,
    summary: {
      active: alerts.filter((alert) => alert.status === "active").length,
      acknowledged: alerts.filter((alert) => alert.status === "acknowledged").length,
      silenced: alerts.filter((alert) => alert.status === "silenced").length,
      resolved: alerts.filter((alert) => alert.status === "resolved").length,
      warning: alerts.filter((alert) => alert.status !== "resolved" && alert.status !== "silenced" && alert.severity === "warning").length,
      critical: alerts.filter((alert) => alert.status !== "resolved" && alert.status !== "silenced" && alert.severity === "critical").length,
    },
  });
}

function updateAlert(request: PluginRequest, response: PluginResponse): void {
  noStore(response);
  if (!isAdmin(request)) return void jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
  try {
    const body = JSON.parse(request.body || "{}") as Record<string, unknown>;
    const id = typeof body.id === "string" ? body.id : "";
    const action = typeof body.action === "string" ? body.action : "";
    if (!id || !new Set(["acknowledge", "silence", "unsilence", "resolve"]).has(action)) {
      return void jsonResponse(response, { ok: false, error: "invalid alert update" }, 400);
    }
    const alert = registry.updateAlert(id, action as "acknowledge" | "silence" | "unsilence" | "resolve", adminActor(request), typeof body.until === "string" ? body.until : undefined);
    if (!alert) return void jsonResponse(response, { ok: false, error: "alert not found" }, 404);
    jsonResponse(response, { ok: true, data: alert });
  } catch (error) {
    jsonResponse(response, { ok: false, error: errorMessage(error) }, error instanceof SyntaxError ? 400 : 422);
  }
}

async function listActions(request: PluginRequest, response: PluginResponse): Promise<void> {
  noStore(response);
  if (!isAdmin(request)) {
    jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
    return;
  }
  try {
    const tasks = await server.call<unknown[]>("admin:getTasks");
    const liveActions = (Array.isArray(tasks) ? tasks : []).map(projectDiskyAction).filter(Boolean);
    const byTask = new Map(liveActions.flatMap((action) => typeof action?.task_id === "string" ? [[action.task_id, action]] : []));
    const actions = controls.actions().map((audit) => ({ ...audit, ...(audit.task_id ? byTask.get(audit.task_id) : {}) }));
    jsonResponse(response, { ok: true, data: actions });
  } catch (error) {
    console.error(`disky: action history query failed: ${errorMessage(error)}`);
    jsonResponse(response, { ok: false, error: "action history query failed" }, 502);
  }
}

async function createAction(request: PluginRequest, response: PluginResponse): Promise<void> {
  noStore(response);
  if (!isAdmin(request)) {
    jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
    return;
  }
  const settings = await configuredSettings();
  if (!settings.container_actions_enabled) {
    jsonResponse(response, { ok: false, error: "container actions are disabled in plugin settings" }, 403);
    return;
  }
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(request.body || "{}");
  } catch (error) {
    jsonResponse(response, { ok: false, error: errorMessage(error) }, 400);
    return;
  }
  const action = typeof body.action === "string" ? body.action : "";
  const confirmation = typeof body.confirm_resource_id === "string" ? body.confirm_resource_id : "";
  const clientUUID = typeof body.client_uuid === "string" ? body.client_uuid : "";
  const providerInstance = typeof body.provider_instance === "string" ? body.provider_instance : "";
  const resourceID = typeof body.resource_id === "string" ? body.resource_id : "";
  if (!new Set(["start", "stop", "restart"]).has(action) ||
      optionalIdentifierQuery(clientUUID) !== clientUUID ||
      optionalIdentifierQuery(providerInstance) !== providerInstance ||
      optionalIdentifierQuery(resourceID) !== resourceID) {
    jsonResponse(response, { ok: false, error: "invalid container action request" }, 400);
    return;
  }
  if (confirmation !== resourceID) {
    jsonResponse(response, { ok: false, error: "resource confirmation does not match the requested target" }, 409);
    return;
  }
  const snapshot = registry.list({ source_client_uuid: clientUUID, provider: "docker", provider_instance: providerInstance })[0];
  const resource = snapshot?.resources.find((item) => item.id === resourceID && item.type === "docker.container");
  if (!snapshot || snapshot.stale || !resource) {
    jsonResponse(response, { ok: false, error: "active Docker container resource not found" }, 404);
    return;
  }
  const containerID = typeof resource.attributes?.container_id === "string" ? resource.attributes.container_id : "";
  if (!/^[a-f0-9]{12,64}$/i.test(containerID)) {
    jsonResponse(response, { ok: false, error: "container has no safe Docker ID" }, 422);
    return;
  }
  const metadata = Buffer.from(JSON.stringify({
    action,
    client_uuid: clientUUID,
    provider_instance: providerInstance,
    resource_id: resourceID,
    resource_name: resource.name || containerID.slice(0, 12),
    requested_at: new Date().toISOString(),
  })).toString("base64url");
  const command = `${DISKY_ACTION_PREFIX}${metadata}\ndocker ${action} -- ${containerID}`;
  const audit = controls.beginAction({
    requested_by: adminActor(request), action: action as "start" | "stop" | "restart",
    source_client_uuid: clientUUID, provider: "docker", provider_instance: providerInstance,
    resource_id: resourceID, resource_name: resource.name || containerID.slice(0, 12), target_id: containerID,
  });
  try {
    const result = await server.call<Record<string, unknown>>("admin:exec", { command, clients: [clientUUID] });
    const taskID = typeof result.task_id === "string" ? result.task_id : undefined;
    const persisted = controls.finishAction(audit.id, { task_id: taskID });
    jsonResponse(response, { ok: true, data: { ...result, ...persisted } }, 202);
  } catch (error) {
    controls.finishAction(audit.id, { error: errorMessage(error) });
    console.error(`disky: container action failed: ${errorMessage(error)}`);
    jsonResponse(response, { ok: false, error: errorMessage(error) }, 502);
  }
}

async function patrolSummary(request: PluginRequest, response: PluginResponse): Promise<void> {
  noStore(response);
  if (!isAdmin(request)) {
    jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
    return;
  }
  const settings = await configuredSettings();
  const health = registry.health();
  jsonResponse(response, {
    ok: true,
    data: {
      enabled: settings.patrol_enabled,
      mode: "watch_only",
      checked_at: new Date().toISOString(),
      verified_resources: registry.overview().resources,
      issues: health.issues,
      status: health.status,
    },
  });
}

async function pluginSettings(request: PluginRequest, response: PluginResponse): Promise<void> {
  noStore(response);
  if (!isAdmin(request)) {
    jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
    return;
  }
  jsonResponse(response, { ok: true, data: await configuredSettings() });
}

async function updatePluginSettings(request: PluginRequest, response: PluginResponse): Promise<void> {
  noStore(response);
  if (!isAdmin(request)) {
    jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
    return;
  }
  try {
    const settings = controls.updateSettings(JSON.parse(request.body || "{}"));
    registry.setHealthPolicy({
      container_memory_warning_percent: settings.container_memory_warning_percent,
      container_memory_critical_percent: settings.container_memory_critical_percent,
    });
    jsonResponse(response, { ok: true, data: settings });
  } catch (error) {
    jsonResponse(response, { ok: false, error: errorMessage(error) }, error instanceof SyntaxError ? 400 : 422);
  }
}

function projectDiskyAction(task: unknown): Record<string, unknown> | null {
  if (!task || typeof task !== "object") return null;
  const record = task as Record<string, unknown>;
  const command = typeof record.command === "string" ? record.command : "";
  const firstLine = command.split("\n", 1)[0];
  if (!firstLine.startsWith(DISKY_ACTION_PREFIX)) return null;
  try {
    const metadata = JSON.parse(Buffer.from(firstLine.slice(DISKY_ACTION_PREFIX.length), "base64url").toString("utf8"));
    const results = Array.isArray(record.results) ? record.results : [];
    const finished = results.length > 0 && results.every((item) => item && typeof item === "object" &&
      (item as Record<string, unknown>).exit_code !== null && (item as Record<string, unknown>).exit_code !== undefined);
    const failed = finished && results.some((item) => Number((item as Record<string, unknown>).exit_code) !== 0);
    return {
      task_id: record.task_id,
      ...metadata,
      status: !finished ? "running" : failed ? "failed" : "completed",
      results,
    };
  } catch {
    return null;
  }
}

function healthSummary(request: PluginRequest, response: PluginResponse): void {
  noStore(response);
  if (!isAdmin(request)) {
    jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
    return;
  }
  jsonResponse(response, { ok: true, data: registry.health() });
}

async function clientStatus(request: PluginRequest, response: PluginResponse): Promise<void> {
  noStore(response);
  if (!isAdmin(request)) {
    jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
    return;
  }
  const raw = request.query.uuids || "";
  const uuids = raw.split(",").map((value) => value.trim()).filter(Boolean);
  if (uuids.length > 200 || uuids.some((value) => optionalIdentifierQuery(value) !== value)) {
    jsonResponse(response, { ok: false, error: "invalid client UUID list" }, 400);
    return;
  }
  try {
    const data = await server.call<Record<string, unknown>>(
      "common:getNodesLatestStatus",
      uuids.length ? { uuids } : {},
    );
    jsonResponse(response, { ok: true, data: normalizeLatestStatuses(data) });
  } catch (error) {
    console.error(`disky: latest client status query failed: ${errorMessage(error)}`);
    jsonResponse(response, { ok: false, error: "latest client status query failed" }, 502);
  }
}

const LATEST_STATUS_FIELDS = {
  Client: "client",
  Time: "time",
  Cpu: "cpu",
  Gpu: "gpu",
  Ram: "ram",
  RamTotal: "ram_total",
  Swap: "swap",
  SwapTotal: "swap_total",
  Load: "load",
  Load5: "load5",
  Load15: "load15",
  Temp: "temp",
  Disk: "disk",
  DiskTotal: "disk_total",
  Disks: "disks",
  NetIn: "net_in",
  NetOut: "net_out",
  NetTotalUp: "net_total_up",
  NetTotalDown: "net_total_down",
  Process: "process",
  Connections: "connections",
  ConnectionsUdp: "connections_udp",
  Online: "online",
  Uptime: "uptime",
  Ping: "ping",
  Extensions: "extensions",
} as const;

function normalizeLatestStatuses(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).map(([uuid, raw]) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [uuid, raw];
    const source = raw as Record<string, unknown>;
    const normalized = { ...source };
    for (const [goName, jsonName] of Object.entries(LATEST_STATUS_FIELDS)) {
      if (normalized[jsonName] === undefined && source[goName] !== undefined) {
        normalized[jsonName] = source[goName];
      }
    }
    return [uuid, normalized];
  }));
}

function listSnapshots(request: PluginRequest, response: PluginResponse): void {
  noStore(response);
  if (!isAdmin(request)) {
    jsonResponse(response, { ok: false, error: "administrator authentication required" }, 401);
    return;
  }
  const sourceClientUUID = optionalIdentifierQuery(request.query.client_uuid);
  const provider = optionalIdentifierQuery(request.query.provider);
  const providerInstance = optionalIdentifierQuery(request.query.provider_instance);
  if (sourceClientUUID === null || provider === null || providerInstance === null) {
    jsonResponse(response, { ok: false, error: "invalid query filter" }, 400);
    return;
  }
  const filter = {
    ...(sourceClientUUID ? { source_client_uuid: sourceClientUUID } : {}),
    ...(provider ? { provider } : {}),
    ...(providerInstance ? { provider_instance: providerInstance } : {}),
  };
  const view = request.query.view || "summary";
  if (view === "full") {
    if (!sourceClientUUID || !provider || !providerInstance) {
      jsonResponse(response, {
        ok: false,
        error: "full view requires client_uuid, provider, and provider_instance",
      }, 400);
      return;
    }
    const snapshot = registry.list(filter)[0];
    if (!snapshot) {
      jsonResponse(response, { ok: false, error: "snapshot not found" }, 404);
      return;
    }
    jsonResponse(response, { ok: true, data: snapshot });
    return;
  }
  if (view !== "summary") {
    jsonResponse(response, { ok: false, error: "view must be summary or full" }, 400);
    return;
  }
  const offset = boundedIntegerQuery(request.query.offset, 0, 0, 100000);
  const limit = boundedIntegerQuery(request.query.limit, 50, 1, 100);
  if (offset === null || limit === null) {
    jsonResponse(response, { ok: false, error: "invalid pagination" }, 400);
    return;
  }
  const summaries = registry.summaries(filter);
  jsonResponse(response, {
    ok: true,
    data: summaries.slice(offset, offset + limit),
    pagination: {
      offset,
      limit,
      total: summaries.length,
      has_more: offset + limit < summaries.length,
    },
  });
}

function agentClientUUID(request: PluginRequest): string | undefined {
  const principal = request.context?.principal;
  if (principal?.type !== "agent") return undefined;
  const clientUUID = principal.client_uuid || request.context.client_uuid;
  return typeof clientUUID === "string" && clientUUID.length > 0 ? clientUUID : undefined;
}

function isAdmin(request: PluginRequest): boolean {
  const principal = request.context?.principal;
  return principal?.roles?.includes("admin") === true || request.context?.role === "admin";
}

function adminActor(request: PluginRequest): string {
  const principal = request.context?.principal;
  if (principal?.type === "user") return principal.user_uuid || "admin";
  if (principal?.type === "api_key") return "api_key";
  return "admin";
}

async function configuredDefaultTTL(): Promise<number> {
  return (await configuredSettings()).default_ttl_seconds;
}

async function configuredSettings() {
  const config = await server.getConfig<Record<string, unknown>>();
  const persisted = controls.settings();
  // Managed Komari configuration seeds existing v0.1 installations. After an
  // operator updates settings through Disky, the persisted values are the
  // runtime authority and survive plugin reloads and package upgrades.
  if (controls.initialized()) return persisted;
  const warning = boundedSetting(config.container_memory_warning_percent, persisted.container_memory_warning_percent, 1, 99);
  return controls.updateSettings({
    default_ttl_seconds: boundedSetting(config.default_ttl_seconds, persisted.default_ttl_seconds, LIMITS.minTTLSeconds, LIMITS.maxTTLSeconds),
    patrol_enabled: config.patrol_enabled ?? persisted.patrol_enabled,
    container_actions_enabled: config.container_actions_enabled ?? persisted.container_actions_enabled,
    container_memory_warning_percent: warning,
    container_memory_critical_percent: boundedSetting(config.container_memory_critical_percent, persisted.container_memory_critical_percent, warning + 1, 100),
  });
}

function boundedSetting(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, Math.round(parsed)));
}

function optionalIdentifierQuery(value: string | undefined): string | undefined | null {
  if (value === undefined || value === "") return undefined;
  return /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,254}$/.test(value) ? value : null;
}

function boundedIntegerQuery(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number | null {
  if (value === undefined || value === "") return fallback;
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : null;
}

function headerValue(request: PluginRequest, name: string): string {
  const value = request.headers?.[name.toLowerCase()];
  return Array.isArray(value) ? value.join(",") : typeof value === "string" ? value : "";
}

function noStore(response: PluginResponse): void {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
