import { describe, expect, it } from "vitest";
import { SnapshotRegistry, SnapshotRejectedError } from "../src/registry";
import { parseSnapshotInput } from "../src/validation";
import { MemoryStore, validSnapshot } from "./helpers";

const GENERATION_A = "0198cd80-2dc0-7000-8000-000000000001";
const GENERATION_B = "0198cd80-2dc0-7000-8000-000000000002";

describe("SnapshotRegistry", () => {
  it("fully replaces one client/provider/instance scope", () => {
    const store = new MemoryStore();
    const registry = new SnapshotRegistry(store, () => new Date("2026-08-03T00:00:00Z"));
    registry.apply("client-a", parseSnapshotInput(validSnapshot()), 300);
    registry.apply("client-a", parseSnapshotInput(validSnapshot({
      snapshot_id: "snapshot-2",
      sequence: 2,
      resources: [],
    })), 300);
    expect(registry.list()).toHaveLength(1);
    expect(registry.list()[0].snapshot_id).toBe("snapshot-2");
    expect(registry.list()[0].resources).toHaveLength(0);
  });

  it("makes exact snapshot retries idempotent and rejects collisions", () => {
    const store = new MemoryStore();
    const registry = new SnapshotRegistry(store, () => new Date("2026-08-03T00:00:00Z"));
    const input = parseSnapshotInput(validSnapshot());
    expect(registry.apply("client-a", input, 300).status).toBe("accepted");
    expect(registry.apply("client-a", input, 300).status).toBe("duplicate");
    expect(store.saves).toBe(1);
    expectRejection(() => registry.apply("client-a", parseSnapshotInput(validSnapshot({
      snapshot_id: "different",
    })), 300), "conflict");
    expectRejection(() => registry.apply("client-a", parseSnapshotInput(validSnapshot({
      sequence: 2,
    })), 300), "conflict");
  });

  it("rejects stale sequences in the active generation", () => {
    const registry = new SnapshotRegistry(new MemoryStore(), () => new Date("2026-08-03T00:00:00Z"));
    registry.apply("client-a", parseSnapshotInput(validSnapshot()), 300);
    registry.apply("client-a", parseSnapshotInput(validSnapshot({
      snapshot_id: "newer",
      sequence: 2,
    })), 300);
    expectRejection(() => registry.apply("client-a", parseSnapshotInput(validSnapshot({
      snapshot_id: "older",
      sequence: 1,
    })), 300), "stale");
    expect(registry.list()[0].sequence).toBe(2);
  });

  it("requires a new generation to start at one and permanently retires the old generation", () => {
    const store = new MemoryStore();
    const registry = new SnapshotRegistry(store, () => new Date("2026-08-03T00:00:00Z"));
    registry.apply("client-a", parseSnapshotInput(validSnapshot({ generation_id: GENERATION_A })), 300);
    expectRejection(() => registry.apply("client-a", parseSnapshotInput(validSnapshot({
      generation_id: GENERATION_B,
      snapshot_id: "generation-b-2",
      sequence: 2,
    })), 300), "conflict");
    registry.apply("client-a", parseSnapshotInput(validSnapshot({
      generation_id: GENERATION_B,
      snapshot_id: "generation-b-1",
      sequence: 1,
    })), 300);
    expect(registry.list()[0].generation_id).toBe(GENERATION_B);
    expectRejection(() => registry.apply("client-a", parseSnapshotInput(validSnapshot({
      generation_id: GENERATION_A,
      snapshot_id: "generation-a-return",
      sequence: 2,
    })), 300), "retired");

    const reloaded = new SnapshotRegistry(store, () => new Date("2027-08-03T00:00:00Z"));
    reloaded.pruneExpired();
    expectRejection(() => reloaded.apply("client-a", parseSnapshotInput(validSnapshot({
      generation_id: GENERATION_A,
      snapshot_id: "generation-a-late",
      sequence: 3,
    })), 300), "retired");
  });

  it("marks expired snapshots stale and removes them after one day", () => {
    let now = new Date("2026-08-03T00:00:00Z");
    const registry = new SnapshotRegistry(new MemoryStore(), () => now);
    registry.apply("client-a", parseSnapshotInput(validSnapshot({ ttl_seconds: 30 })), 300);
    now = new Date("2026-08-03T00:00:31Z");
    expect(registry.pruneExpired()).toBe(0);
    expect(registry.list()).toHaveLength(1);
    expect(registry.list()[0].stale).toBe(true);
    expect(registry.overview().stale).toBe(1);
    now = new Date("2026-08-04T00:00:31Z");
    expect(registry.pruneExpired()).toBe(1);
    expect(registry.list()).toHaveLength(0);
  });

  it("keeps scopes isolated by authenticated client", () => {
    const registry = new SnapshotRegistry(new MemoryStore(), () => new Date("2026-08-03T00:00:00Z"));
    registry.apply("client-a", parseSnapshotInput(validSnapshot()), 300);
    registry.apply("client-b", parseSnapshotInput(validSnapshot()), 300);
    expect(registry.overview().clients).toBe(2);
    expect(registry.list()).toHaveLength(2);
  });

  it("derives current resource health without persisting a second alert state", () => {
    const registry = new SnapshotRegistry(new MemoryStore(), () => new Date("2026-08-03T00:00:00Z"));
    registry.apply("client-a", parseSnapshotInput(validSnapshot({
      ttl_seconds: 60,
      resources: [
        {
          id: "disk-a", type: "proxmox.physical_disk", name: "sda",
          attributes: { smart_health: "FAILED" },
        },
        {
          id: "storage-a", type: "proxmox.storage", name: "local-zfs",
          metrics: { "capacity.used_bytes": 92, "capacity.total_bytes": 100 },
        },
        {
          id: "service-a", type: "docker.swarm.service", name: "api",
          metrics: { "tasks.running": 1, "tasks.desired": 2 },
        },
        {
          id: "sensor-a", type: "hardware.sensor", name: "CPU Fan", status: "critical",
          attributes: { kind: "fan" }, metrics: { "fault.active": 1 },
        },
      ],
    })), 300);

    expect(registry.health()).toMatchObject({ status: "critical", critical: 2, warning: 2 });
    expect(registry.health().issues.map((issue) => issue.code)).toEqual([
      "hardware_alarm", "smart_failed", "swarm_replicas", "storage_pressure",
    ]);
  });

  it("promotes an expired snapshot to a missing provider and suppresses obsolete resource alerts", () => {
    let now = new Date("2026-08-03T00:00:00Z");
    const registry = new SnapshotRegistry(new MemoryStore(), () => now);
    registry.apply("client-a", parseSnapshotInput(validSnapshot({
      ttl_seconds: 60,
      resources: [{
        id: "disk-a", type: "proxmox.physical_disk", name: "sda",
        attributes: { smart_health: "FAILED" },
      }],
    })), 300);

    now = new Date("2026-08-03T00:01:01Z");
    expect(registry.health()).toMatchObject({ status: "warning", warning: 1, critical: 0 });
    expect(registry.health().issues[0].code).toBe("snapshot_stale");
    now = new Date("2026-08-03T00:03:01Z");
    expect(registry.health()).toMatchObject({ status: "critical", warning: 0, critical: 1 });
    expect(registry.health().issues[0].code).toBe("provider_missing");
  });

  it("surfaces partial collection failures and SMART fallback details", () => {
    const registry = new SnapshotRegistry(new MemoryStore(), () => new Date("2026-08-03T00:00:00Z"));
    registry.apply("client-a", parseSnapshotInput(validSnapshot({ resources: [
      { id: "diag", type: "provider.diagnostic", name: "stats", status: "warning", attributes: { operation: "container-stats", message: "timeout" } },
      { id: "disk", type: "proxmox.physical_disk", name: "nvme0", attributes: { health: "PASSED" }, metrics: { "smart.media_errors": 2, "life.remaining_percent": 92 } },
    ] })), 300);
    expect(registry.health().issues.map((issue) => issue.code).sort()).toEqual(["collection_failed", "smart_warning"]);
    expect(registry.health().issues.find((issue) => issue.code === "collection_failed")?.message).toContain("container-stats");
  });

  it("surfaces Linux hardware reliability failures", () => {
	  const registry = new SnapshotRegistry(new MemoryStore(), () => new Date("2026-08-03T00:00:00Z"));
	  registry.apply("client-a", parseSnapshotInput(validSnapshot({ resources: [
		{ id: "edac", type: "hardware.reliability", name: "UMC0", status: "warning", attributes: { kind: "edac", category: "reliability.ecc" }, metrics: { "ecc.correctable_errors": 2 } },
		{ id: "aer", type: "hardware.reliability", name: "PCIe AER", status: "critical", attributes: { kind: "pcie-aer", category: "reliability.pcie" }, metrics: { "pcie.fatal_errors": 1 } },
	  ] })), 300);
	  expect(registry.health()).toMatchObject({ warning: 1, critical: 1 });
	  expect(registry.health().issues.every((issue) => issue.code === "hardware_alarm")).toBe(true);
  });

  it("keeps manual resolution until the condition clears and reopens only after recurrence", () => {
    let now = new Date("2026-08-03T00:00:00Z");
    const store = new MemoryStore();
    const registry = new SnapshotRegistry(store, () => now);
    const unhealthy = [{ id: "bad", type: "docker.container", name: "bad", status: "running", attributes: { health: "unhealthy" } }];
    registry.apply("client-a", parseSnapshotInput(validSnapshot({ resources: unhealthy })), 300);
    const id = registry.alerts()[0].id;
    registry.updateAlert(id, "resolve", "admin");
    expect(registry.alerts()[0]).toMatchObject({ status: "resolved", resolution: "manual", occurrences: 1 });
    registry.apply("client-a", parseSnapshotInput(validSnapshot({ snapshot_id: "still-bad", sequence: 2, resources: unhealthy })), 300);
    expect(registry.alerts()[0]).toMatchObject({ status: "resolved", resolution: "manual", occurrences: 1 });
    now = new Date("2026-08-03T00:01:00Z");
    registry.apply("client-a", parseSnapshotInput(validSnapshot({ snapshot_id: "cleared", sequence: 3, resources: [] })), 300);
    expect(registry.alerts()[0].condition_cleared_at).toBeTruthy();
    now = new Date("2026-08-03T00:02:00Z");
    registry.apply("client-a", parseSnapshotInput(validSnapshot({ snapshot_id: "bad-again", sequence: 4, resources: unhealthy })), 300);
    expect(registry.alerts()[0]).toMatchObject({ status: "active", occurrences: 2 });
  });

  it("automatically resolves acknowledged and silenced alerts after the condition clears", () => {
    let now = new Date("2026-08-03T00:00:00Z");
    const registry = new SnapshotRegistry(new MemoryStore(), () => now);
    const unhealthy = [{ id: "bad", type: "docker.container", status: "running", attributes: { health: "unhealthy" } }];
    registry.apply("client-a", parseSnapshotInput(validSnapshot({ resources: unhealthy })), 300);
    const id = registry.alerts()[0].id;
    registry.updateAlert(id, "acknowledge", "admin");
    registry.updateAlert(id, "silence", "admin", "2026-08-03T01:00:00Z");
    now = new Date("2026-08-03T00:01:00Z");
    registry.apply("client-a", parseSnapshotInput(validSnapshot({ snapshot_id: "clear", sequence: 2, resources: [] })), 300);
    expect(registry.alerts()[0]).toMatchObject({ status: "resolved", resolution: "automatic" });
  });
});

function expectRejection(action: () => unknown, reason: string): void {
  try {
    action();
    throw new Error("expected SnapshotRejectedError");
  } catch (error) {
    expect(error).toBeInstanceOf(SnapshotRejectedError);
    expect((error as SnapshotRejectedError).reason).toBe(reason);
  }
}
