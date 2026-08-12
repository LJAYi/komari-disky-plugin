import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const page = readFileSync(join(process.cwd(), "pages", "index.html"), "utf8");
const css = readFileSync(join(process.cwd(), "pages", "pulse.css"), "utf8");

describe("provider workspaces", () => {
  it("ships a unified infrastructure Overview before Docker", () => {
    expect(page.indexOf('data-provider-view="overview"')).toBeLessThan(page.indexOf('data-provider-view="docker"'));
    expect(page).toContain('view: "overview", providerView: "overview"');
    expect(page).toContain('function buildInfrastructureModel(snapshots)');
    expect(page).toContain('pulseTablePanel("Nodes"');
    expect(page).toContain('groupedTablePanel("Workloads"');
    expect(page.indexOf('data-provider-view="proxmox"')).toBeLessThan(page.indexOf('data-provider-view="docker"'));
    expect(page.indexOf('data-provider-view="windows_wsl"')).toBeLessThan(page.indexOf('data-provider-view="nvidia"'));
  });

  it("ships cross-provider Storage and Network workspaces after Overview", () => {
    const overview = page.indexOf('data-provider-view="overview"');
    const storage = page.indexOf('data-provider-view="storage"');
    const network = page.indexOf('data-provider-view="network"');
    const proxmox = page.indexOf('data-provider-view="proxmox"');
    expect(overview).toBeLessThan(storage);
    expect(storage).toBeLessThan(network);
    expect(network).toBeLessThan(proxmox);
    expect(page).toContain('function infrastructureStorageWorkspace(snapshots)');
    expect(page).toContain('function infrastructureNetworkWorkspace(snapshots)');
    expect(page).toContain('resource.type === "proxmox.network.interface"');
    expect(page).toContain('groupedTablePanel("Proxmox Networks"');
    expect(page).toContain('root.append(networksTable(snapshots.filter((snapshot) => snapshot.provider === "docker"), ""))');
    expect(css).toContain('.proxmox-network .pulse-table');
  });

  it("ships hardware summaries and detailed read-only sensor inventory", () => {
    expect(page).toContain('data-provider-view="hardware"');
    expect(page).toContain('function hardwareOverviewPanel(snapshots)');
    expect(page).toContain('function hardwareWorkspace(snapshots)');
    expect(page).toContain('resource.type === "hardware.host"');
    expect(page).toContain('resource.type === "hardware.sensor"');
    expect(page).not.toContain('container.append(hardwareSummary)');
    expect(page).toContain('Electrical, energy & controls');
    expect(page).toContain('hardwareSensorFlags(sensor)');
    expect(css).toContain('.hardware-summary-grid');
    expect(css).toContain('.hardware-secondary');
  });

  it("shows partial collection diagnostics and guest configuration topology", () => {
    expect(page).toContain("Collection issues");
    expect(page).toContain("proxmox.virtual_disk");
    expect(page).toContain("proxmox.virtual_nic");
    expect(page).toContain("Guest Network Adapters");
  });

	it("merges bound hardware into Proxmox nodes and hides the standalone view when unused", () => {
	  expect(page).toContain("hardwareForProxmoxNode");
	  expect(page).toContain("Hardware Health");
	  expect(page).toContain("proxmoxNodeDetailPanel");
	  for (const group of ["Thermal", "Cooling", "Power", "Reliability", "Chassis"]) expect(page).toContain(`[\"${group}\"`);
	  expect(page).toContain("hardwareSnapshotIsStandalone");
	});

  it("normalizes logical workloads without counting orchestration instances twice", () => {
    for (const kind of ["proxmox.node", "docker.engine", "proxmox.qemu", "proxmox.lxc", "docker.compose.project", "docker.swarm.stack", "docker.swarm.service", "windows.wsl"]) {
      expect(page).toContain(`"${kind}"`);
    }
    expect(page).toContain('resource.type === "docker.container" && !context.compose.has(resource.id) && !context.swarm.has(resource.id)');
    expect(page).toContain('if (resource.type === "docker.compose.project") kind = "compose"');
    expect(page).toContain('resource.type === "docker.swarm.stack" || resource.type === "docker.swarm.service"');
    expect(page).toContain('resource.type === "docker.swarm.service" && !stackedServices.has(resource.id)');
    expect(page).not.toContain('if (resource.type === "docker.swarm.task") kind =');
    expect(page).toContain('function resourceMetricSources(snapshot, resource)');
    expect(page).toContain('function orchestrationGroupDetailPanel(snapshot, resource)');
    expect(page).toContain('function orchestrationGroupContainers(snapshot, resource)');
    expect(page).toContain('function orchestrationContainerWorkloads(snapshot, group)');
    expect(page).toContain('detail: containerDetailPanel(container, context)');
    expect(page).toContain('containerDetailPanel(resource, { host, runtime: "docker", compose: null, swarm: null })');
    expect(page).toContain('row.children = (workload.children || []).map(infrastructureWorkloadRow)');
    expect(page).toContain('appendPulseRow(tbody, child, columnCount, parentVisible && open)');
    expect(page).toContain('rowClass: "nested-workload-row"');
    expect(page).toContain('function resourceUptimeSeconds(resource)');
    expect(page).toContain('Date.parse(resource?.attributes?.started_at || "")');
    expect(page).toContain('searchText: childServices.map((service) => service.name || service.id).join(" ")');
    expect(page).toContain('item.searchText');
    expect(page).toContain('item.detail?.textContent');
    expect(page).toContain('metric("memory.limit_bytes", "max")');
    expect(page).toContain('"instance", "docker.container"');
    expect(page).toContain('"realized_by", "docker.container"');
    expect(page).toContain('"Compose Project"');
    expect(page).toContain('"Swarm Stack"');
  });

  it("offers functional Overview type and health filters including WSL", () => {
    for (const kind of ["all", "vm", "lxc", "container", "compose", "swarm", "wsl"]) {
      expect(page).toContain(`data-infrastructure-type="${kind}"`);
    }
    for (const state of ["all", "good", "warn", "bad"]) expect(page).toContain(`data-infrastructure-status="${state}"`);
    expect(page).toContain('id="infrastructure-search"');
    expect(page).toContain('["Node", "Type", "Site", "CPU", "Memory", "Disk", "Temperature", "Uptime", "Workloads"]');
    expect(page).not.toContain('["Node", "Type", "Site", "Version"');
    expect(page).not.toContain('groupedTablePanel("Nodes"');
    expect(page).toContain('<nav class="secondary-nav hidden"');
    expect(page).toContain('temperatureCell(node.temperature), textCell(formatDuration(node.uptime)), textCell(node.workloadCount)');
    expect(page).toContain('function updateInfrastructureFilterCounts(model)');
    expect(page).toContain('function updateFilterCount(button, count)');
    expect(page).toContain('badge.classList.toggle("hidden", count === 0)');
    expect(page).toContain('class="filter-count"');
    expect(page).toContain('if (column === "gpu") return textCell(workload.gpuCount || "—")');
    expect(css).toContain('margin: 12px 0 14px;');
    expect(css).toContain('.overview.provider-overview {\n  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));\n  margin-top: 12px;');
    expect(css).toContain('.infrastructure-filters .status-filter button + button { border-left: 1px solid var(--pulse-border-subtle); }');
    expect(css).toContain('border: 1px solid var(--pulse-border);\n  border-radius: 5px;');
  });

  it("keeps Pulse view controls synchronized in the unified Overview", () => {
    for (const field of ["infrastructureGrouped", "infrastructureDisplay", "infrastructureRange", "infrastructureColumns"]) expect(page).toContain(field);
    expect(page).toContain('id="infrastructure-view-controls"');
    expect(page).toContain('function renderInfrastructureControls()');
    expect(page).toContain('function infrastructureTrendCell(item, metric)');
    expect(page).toContain('function infrastructureHistorySamples(item)');
    expect(page).toContain('state.infrastructureGrouped ? groupedTablePanel("Workloads"');
    expect(page).toContain('provider: snapshot.provider');
    expect(page).toContain('option("site", "Site")');
    expect(page).toContain('disky.infrastructure.saved-filter');
    expect(css).toContain('.infrastructure-filters { display: flex; align-items: center; justify-content: flex-start;');
    expect(css).toContain('.infrastructure-view-controls .columns-control { margin-left: 0; }');
    expect(css).toContain('.infrastructure-view-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }');
    expect(page).toContain('kind: "proxmox", kindLabel: "Proxmox"');
    expect(page).toContain('kind: "docker", kindLabel: "Docker"');
    expect(page).toContain('const nodeName = state.clientNames.get(snapshot.source_client_uuid) || nodeResource?.name || site || snapshot.source_client_uuid');
    expect(page).toContain('const nodeSite = site || nodeResource?.name || nodeName');
    expect(page).toContain('site: nodeSite, parent: nodeName');
    expect(page).toContain('kindLabel: kind === "vm" ? "VM" : "LXC"');
    expect(page).toContain('kind: "wsl", kindLabel: "WSL"');
    expect(page).toContain('kindLabel: "Container"');
  });

  it("ships Docker inventory views", () => {
    for (const view of ["images", "storage", "networks"]) {
      expect(page).toContain(`data-disky-view="${view}"`);
    }
    for (const type of ["docker.image", "docker.volume", "docker.network"]) {
      expect(page).toContain(`"${type}"`);
    }
    for (const metric of ["cpu.percent", "memory.used_bytes", "storage.layers_bytes"]) {
      expect(page).toContain(`["${metric}"]`);
    }
  });

  it("surfaces Swarm stacks without hiding their services", () => {
    expect(page).toContain('groupedTablePanel("Swarm Stacks"');
    expect(page).toContain('groupedTablePanel("Swarm Services"');
    expect(page).toContain('["Stack", "Host", "Services", "Tasks", "Grouping", "State"]');
  });

  it("ships Proxmox storage, disk, and network inventory views", () => {
    for (const type of ["proxmox.storage", "proxmox.physical_disk", "proxmox.zfs_pool", "proxmox.network.interface"]) {
      expect(page).toContain(`"${type}"`);
    }
    expect(page).toContain("Physical Disks & SMART");
    expect(page).toContain("ZFS Pools");
    expect(page).not.toContain('["Node", "System", "Version", "CPU", "Sockets", "Cores", "State", "Details"]');
    expect(page).toContain('const qemuDiskIsUntrusted = values.some((resource) => resource?.type === "proxmox.qemu")');
    expect(page).toContain('diskUsed: qemuDiskIsUntrusted ? null : diskUsedValue');
    expect(page).toContain('const untrustedQEMUZero = resource.type === "proxmox.qemu"');
  });

  it("ships functional Pulse-style Proxmox controls and real trend loading", () => {
    for (const field of ["proxmoxType", "proxmoxStatus", "proxmoxGrouped", "proxmoxDisplay", "proxmoxRange"]) expect(page).toContain(field);
    for (const range of ["1h", "12h", "24h", "7d"]) expect(page).toContain(`["${range}", "${range}"]`);
    expect(page).toContain("function proxmoxColumnsControl()");
    expect(page).toContain("disky.proxmox.columns");
    expect(page).toContain("disky.proxmox.saved-filter");
    expect(page).toContain("/api/disky/v1/history?");
    expect(page).toContain("function drawTrend(canvas, values, color, bounds = {})");
    expect(page).toContain("window.devicePixelRatio");
    expect(page).toContain("context.setTransform(ratio, 0, 0, ratio, 0, 0)");
    expect(page).toContain('{ minimum: 0, maximum: 100 }');
    expect(page).toContain("function mergeTrendSample(samples, current)");
    expect(page).toContain("function infrastructureCurrentSample(item)");
    expect(page).toContain("function proxmoxCurrentSample(snapshot, resource)");
    expect(page).not.toContain("fakeTrend");
  });

  it("surfaces derived provider and resource health", () => {
    expect(page).toContain('id="health"');
    expect(page).toContain('/api/disky/v1/health');
    expect(page).toContain("需要处理的资源问题");
  });

  it("ships a dedicated NVIDIA GPU inventory view and empty state", () => {
    expect(page).toContain('data-provider-view="nvidia"');
    expect(page).toContain('resource.type !== "nvidia.gpu"');
    for (const metric of [
      "utilization.percent", "memory.used_bytes", "memory.total_bytes",
      "temperature.celsius", "power.draw_watts", "power.limit_watts",
    ]) expect(page).toContain(`metrics["${metric}"]`);
    expect(page).toContain("UUID / Index");
    expect(page).toContain("暂无 NVIDIA GPU 快照。");
    expect(page).toContain("未发现 GPU");
    expect(page).not.toContain('["Model", "Host", "UUID / Index", "Driver", "Utilization", "Memory", "Temp", "Power", "Details"]');
  });

  it("uses row chevrons for WSL and Slurm details", () => {
    expect(page).toContain('`wsl:${snapshot.source_client_uuid}:${resource.id}`');
    expect(page).toContain('`slurm:${snapshot.source_client_uuid}:${resource.id}`');
    expect(page).toContain("hostNameCell(resource.name || resource.id, resource.status)");
    expect(page).not.toContain('["Distribution", "Version", "Parent", "State", "Stable GUID", "Default UID", "Details"]');
  });

  it("keeps Docker Overview and Containers behavior distinct", () => {
    expect(page).toContain('dockerSnapshots.length && state.view === "overview"');
    expect(page).not.toContain('state.view === "overview" || state.view === "containers"');
  });

  it("ships real operations navigation and container actions", () => {
    for (const view of ["alerts", "actions", "patrol", "settings"]) {
      expect(page).toContain(`data-operation-view="${view}"`);
    }
    expect(page).toContain('requestJSON(`/api/disky/v1/${state.operationView}`)');
    expect(page).toContain("containerActionCell(snapshot, resource)");
    expect(page).toContain('requestJSON("/api/disky/v1/actions", { method: "POST"');
    expect(page).toContain('window.top.location.href = "/admin/plugins/config"');
  });

  it("uses leading chevrons without trailing Docker View columns", () => {
    expect(page).toContain('element("span", "row-chevron")');
    for (const header of [
      '"Mounts", "Details"', '"Created", "Details"', '"Mountpoint", "Details"',
      '"IPv6", "Details"', '"Service names", "Details"', '"State", "Details"',
    ]) expect(page).not.toContain(header);
    expect(page).not.toContain('button.textContent = "View"');
  });

  it("combines compact 3-by-2 container cards with structured detail", () => {
    expect(page).toContain('"inline-detail-surface container-hybrid-detail"');
    for (const card of ["Runtime", "Health", "Identity", "Ports", "Networks", "Mounts"]) {
      expect(page).toContain(`containerDetailCard("${card}")`);
    }
    expect(page).toContain('appendContainerKeyValues(ports');
    expect(page).toContain('appendContainerKeyValues(networks');
    expect(page).toContain('appendContainerKeyValues(mounts');
    expect(page).not.toContain('container-structured-head');
    expect(page).toContain('navigator.clipboard.writeText');
    expect(page).toContain('Labels & raw data');
    expect(page).not.toContain('["Metrics", [["CPU"');
  });

});
