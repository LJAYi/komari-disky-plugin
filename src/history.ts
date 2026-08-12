import type { StoredSnapshot } from "./types";

const fs = require("node:fs");
const path = require("node:path");

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_SAMPLE_INTERVAL_MS = 60 * 1000;
const METRIC_KEYS = [
  "cpu.ratio", "cpu.percent",
  "memory.used_bytes", "memory.total_bytes", "memory.limit_bytes",
  "disk.used_bytes", "disk.total_bytes",
  "network.rx_bytes", "network.tx_bytes",
  "disk.read_bytes", "disk.write_bytes",
  "block.read_bytes", "block.write_bytes",
  "temperature.celsius", "temperature.max_celsius", "temperature.cpu_package_celsius",
  "power.draw_watts", "power.total_watts", "utilization.percent", "alarms.active",
	"value", "power.average_watts", "energy.joules", "fan.minimum_rpm",
	"ecc.correctable_errors", "ecc.uncorrectable_errors",
	"pcie.correctable_errors", "pcie.uncorrectable_errors", "pcie.fatal_errors",
	"cpu.throttle.package_events", "cpu.throttle.core_events",
	"watchdog.status_flags", "watchdog.boot_status_flags", "alerts.warning", "alerts.critical",
  "gpus.allocated", "gpus.configured", "jobs.running", "jobs.pending", "jobs.other",
  "cpus.allocated", "cpus.idle", "cpus.other", "cpus.total",
] as const;
const HISTORY_RESOURCE_TYPES = new Set([
  "proxmox.node", "proxmox.qemu", "proxmox.lxc",
  "docker.engine", "docker.container", "windows.wsl",
	"hardware.host", "hardware.sensor", "hardware.reliability", "nvidia.gpu", "slurm.cluster", "slurm.partition",
]);

export interface ResourceMetricSample {
  collected_at: string;
  metrics: Record<string, number>;
}

interface HistoryDatabase {
  schema_version: 1;
  series: Record<string, Record<string, ResourceMetricSample[]>>;
}

export class ResourceHistoryStore {
  private readonly file: string;
  private readonly temporaryFile: string;
  private database: HistoryDatabase;

  constructor(storageDirectory: string, private readonly now: () => Date = () => new Date()) {
    this.file = path.join(storageDirectory, "resource-history-v1.json");
    this.temporaryFile = `${this.file}.tmp`;
    this.database = this.load();
  }

  record(snapshot: StoredSnapshot): void {
    if (!new Set(["proxmox", "docker", "windows_wsl", "hardware", "nvidia", "slurm"]).has(snapshot.provider)) return;
    const timestamp = Date.parse(snapshot.collected_at);
    if (!Number.isFinite(timestamp)) return;
    const scope = historyScope(snapshot.source_client_uuid, snapshot.provider, snapshot.provider_instance);
    const resources = this.database.series[scope] ||= {};
    let changed = false;
    for (const resource of snapshot.resources) {
      if (!HISTORY_RESOURCE_TYPES.has(resource.type)) continue;
      const metrics = Object.fromEntries(METRIC_KEYS.flatMap((key) => {
        const value = resource.metrics?.[key];
        return Number.isFinite(value) ? [[key, value as number]] : [];
      }));
      const attributes = resource.attributes || {};
      if (!Number.isFinite(metrics["memory.total_bytes"]) && Number.isFinite(Number(attributes.max_memory_bytes))) {
        metrics["memory.total_bytes"] = Number(attributes.max_memory_bytes);
      }
      if (!Number.isFinite(metrics["memory.total_bytes"]) && Number.isFinite(metrics["memory.limit_bytes"])) {
        metrics["memory.total_bytes"] = metrics["memory.limit_bytes"];
      }
      if (!Number.isFinite(metrics["disk.total_bytes"]) && Number.isFinite(Number(attributes.max_disk_bytes))) {
        metrics["disk.total_bytes"] = Number(attributes.max_disk_bytes);
      }
      if (!Object.keys(metrics).length) continue;
      const samples = resources[resource.id] ||= [];
      const previous = samples.at(-1);
      if (previous && timestamp - Date.parse(previous.collected_at) < MIN_SAMPLE_INTERVAL_MS) continue;
      samples.push({ collected_at: snapshot.collected_at, metrics });
      changed = true;
    }
    if (!changed) return;
    this.prune();
    this.save();
  }

  query(sourceClientUUID: string, provider: string, providerInstance: string, since: Date): Record<string, ResourceMetricSample[]> {
    const series = this.database.series[historyScope(sourceClientUUID, provider, providerInstance)] || {};
    const cutoff = since.getTime();
    return Object.fromEntries(Object.entries(series).flatMap(([resourceID, samples]) => {
      const selected = samples.filter((sample) => Date.parse(sample.collected_at) >= cutoff);
      return selected.length ? [[resourceID, downsample(backfillTotals(selected), 160)]] : [];
    }));
  }

  private prune(): void {
    const cutoff = this.now().getTime() - RETENTION_MS;
    for (const [scope, resources] of Object.entries(this.database.series)) {
      for (const [resourceID, samples] of Object.entries(resources)) {
        resources[resourceID] = samples.filter((sample) => Date.parse(sample.collected_at) >= cutoff);
        if (!resources[resourceID].length) delete resources[resourceID];
      }
      if (!Object.keys(resources).length) delete this.database.series[scope];
    }
  }

  private load(): HistoryDatabase {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    if (!fs.existsSync(this.file)) return { schema_version: 1, series: {} };
    const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
    if (parsed?.schema_version !== 1 || !parsed.series || typeof parsed.series !== "object") {
      throw new Error("unsupported Disky resource history schema");
    }
    return parsed as HistoryDatabase;
  }

  private save(): void {
    fs.writeFileSync(this.temporaryFile, `${JSON.stringify(this.database)}\n`, { mode: 0o600 });
    fs.renameSync(this.temporaryFile, this.file);
  }
}

function backfillTotals(samples: ResourceMetricSample[]): ResourceMetricSample[] {
  const known = new Map<string, number>();
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    for (const key of ["memory.total_bytes", "disk.total_bytes"]) {
      const value = samples[index].metrics[key];
      if (Number.isFinite(value)) known.set(key, value);
    }
  }
  return samples.map((sample) => ({ collected_at: sample.collected_at, metrics: {
    ...Object.fromEntries([...known].filter(([key]) => !Number.isFinite(sample.metrics[key]))), ...sample.metrics,
  } }));
}

function historyScope(clientUUID: string, provider: string, providerInstance: string): string {
  return `${clientUUID}\u0000${provider}\u0000${providerInstance}`;
}

function downsample(samples: ResourceMetricSample[], maximum: number): ResourceMetricSample[] {
  if (samples.length <= maximum) return samples;
  const step = (samples.length - 1) / (maximum - 1);
  return Array.from({ length: maximum }, (_, index) => samples[Math.round(index * step)]);
}
