import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ControlRegistry } from "../src/control-registry";
import { JsonFileControlStore } from "../src/control-store";

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));

describe("Disky control state", () => {
  it("persists validated settings including explicit default values", () => {
    const directory = temporaryDirectory();
    const registry = new ControlRegistry(new JsonFileControlStore(directory));
    expect(registry.initialized()).toBe(false);
    registry.updateSettings({ container_actions_enabled: true, container_memory_warning_percent: 80, container_memory_critical_percent: 90 });
    registry.updateSettings({ container_actions_enabled: false });
    const reloaded = new ControlRegistry(new JsonFileControlStore(directory));
    expect(reloaded.initialized()).toBe(true);
    expect(reloaded.settings()).toMatchObject({ container_actions_enabled: false, container_memory_warning_percent: 80, container_memory_critical_percent: 90 });
    expect(() => registry.updateSettings({ container_memory_warning_percent: 95, container_memory_critical_percent: 90 })).toThrow();
    expect(() => registry.updateSettings({ container_memory_warning_percent: 96 })).toThrow(/lower than critical/);
    expect(() => registry.updateSettings({ container_memory_critical_percent: 75 })).toThrow(/lower than critical/);
  });

  it("creates stable resource bindings and updates the target without duplication", () => {
    const directory = temporaryDirectory();
    const registry = new ControlRegistry(new JsonFileControlStore(directory), () => new Date("2026-08-12T00:00:00Z"));
    const input = { source_client_uuid: "pve-client", provider: "proxmox", provider_instance: "site-a", resource_id: "proxmox.qemu:105", target_client_uuid: "guest-client" };
    const first = registry.bind(input);
    const updated = registry.bind({ ...input, target_client_uuid: "renamed-client" });
    expect(updated.id).toBe(first.id);
    expect(registry.bindings()).toHaveLength(1);
    expect(updated.target_client_uuid).toBe("renamed-client");
    expect(registry.remove(first.id)).toBe(true);
    expect(registry.remove(first.id)).toBe(false);
  });

  it("writes private, parseable control state", () => {
    const directory = temporaryDirectory();
    new ControlRegistry(new JsonFileControlStore(directory)).updateSettings({ patrol_enabled: false });
    expect(JSON.parse(readFileSync(join(directory, "control-v1.json"), "utf8"))).toMatchObject({ schema_version: 1, settings_initialized: true });
  });

  it("keeps a durable bounded action audit independent of Komari task retention", () => {
    const registry = new ControlRegistry(new JsonFileControlStore(temporaryDirectory()), () => new Date("2026-08-12T01:00:00Z"));
    const started = registry.beginAction({ requested_by: "admin", action: "restart", source_client_uuid: "client", provider: "docker", provider_instance: "local", resource_id: "docker.container:web", resource_name: "web", target_id: "0123456789ab" });
    const finished = registry.finishAction(started.id, { task_id: "task-1" });
    expect(finished).toMatchObject({ status: "submitted", task_id: "task-1", requested_by: "admin" });
    expect(registry.actions()).toEqual([finished]);
  });
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "komari-disky-control-"));
  directories.push(directory);
  return directory;
}
