import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ResourceHistoryStore } from "../src/history";
import type { StoredSnapshot } from "../src/types";

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));

function snapshot(collectedAt: string, sequence: number, value: number): StoredSnapshot {
  return {
    schema_version: 1, generation_id: "g", mode: "full", provider: "proxmox", provider_instance: "site-a",
    snapshot_id: `s-${sequence}`, sequence, collected_at: collectedAt, source_client_uuid: "client-a",
    received_at: collectedAt, expires_at: collectedAt, ttl_seconds: 60, capabilities: [], relationships: [],
    resources: [{ id: "proxmox.qemu:100", type: "proxmox.qemu", attributes: { max_memory_bytes: 4096 }, metrics: { "cpu.ratio": value, "memory.used_bytes": 1024, ignored: 42 } }],
  };
}

describe("ResourceHistoryStore", () => {
  it("retains real Proxmox metrics at one-minute resolution", () => {
    const directory = mkdtempSync(join(tmpdir(), "disky-history-")); directories.push(directory);
    const now = new Date("2026-08-10T12:10:00Z");
    const store = new ResourceHistoryStore(directory, () => now);
    store.record(snapshot("2026-08-10T12:00:00Z", 1, 0.1));
    store.record(snapshot("2026-08-10T12:00:30Z", 2, 0.2));
    store.record(snapshot("2026-08-10T12:01:00Z", 3, 0.3));
    const result = store.query("client-a", "proxmox", "site-a", new Date("2026-08-10T11:00:00Z"));
    expect(result["proxmox.qemu:100"]).toEqual([
      { collected_at: "2026-08-10T12:00:00Z", metrics: { "cpu.ratio": 0.1, "memory.used_bytes": 1024, "memory.total_bytes": 4096 } },
      { collected_at: "2026-08-10T12:01:00Z", metrics: { "cpu.ratio": 0.3, "memory.used_bytes": 1024, "memory.total_bytes": 4096 } },
    ]);
  });

  it("records Docker container metrics in a provider-isolated scope", () => {
    const directory = mkdtempSync(join(tmpdir(), "disky-history-")); directories.push(directory);
    const now = new Date("2026-08-10T12:10:00Z"); const store = new ResourceHistoryStore(directory, () => now);
    const input = snapshot("2026-08-10T12:00:00Z", 1, 0.1);
    input.provider = "docker"; input.resources = [{ id: "docker.container:abc", type: "docker.container", metrics: {
      "cpu.percent": 12, "memory.used_bytes": 100, "memory.limit_bytes": 400, "network.rx_bytes": 10,
    } }];
    store.record(input);
    expect(store.query("client-a", "docker", "site-a", new Date("2026-08-10T11:00:00Z"))["docker.container:abc"][0].metrics).toMatchObject({
      "cpu.percent": 12, "memory.total_bytes": 400, "network.rx_bytes": 10,
    });
    expect(store.query("client-a", "proxmox", "site-a", new Date("2026-08-10T11:00:00Z"))).toEqual({});
  });

  it("records hardware, NVIDIA, and Slurm trend metrics", () => {
    const directory = mkdtempSync(join(tmpdir(), "disky-history-")); directories.push(directory);
    const store = new ResourceHistoryStore(directory, () => new Date("2026-08-10T12:10:00Z"));
    for (const [provider, type, id, metrics] of [
      ["hardware", "hardware.sensor", "sensor:cpu", { "temperature.celsius": 51 }],
	  ["hardware", "hardware.reliability", "edac:0", { "ecc.correctable_errors": 2, "ecc.uncorrectable_errors": 0 }],
      ["nvidia", "nvidia.gpu", "gpu:0", { "temperature.celsius": 48, "power.draw_watts": 120, "utilization.percent": 73 }],
      ["slurm", "slurm.cluster", "slurm:main", { "jobs.running": 2, "gpus.allocated": 3 }],
    ] as const) {
      const input = snapshot("2026-08-10T12:00:00Z", 1, 0.1);
      input.provider = provider; input.resources = [{ id, type, metrics }]; store.record(input);
      expect(store.query("client-a", provider, "site-a", new Date("2026-08-10T11:00:00Z"))[id][0].metrics).toEqual(metrics);
    }
  });
});
