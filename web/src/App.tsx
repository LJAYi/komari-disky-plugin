import { useState } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { diskyApi } from "./api";
import type { NavigationKey, Resource, Snapshot, SnapshotSummary } from "./domain";
import type { Binding } from "./domain";

const navigation: Array<[NavigationKey, string]> = [
  ["overview", "Overview"], ["storage", "Storage"], ["network", "Network"], ["proxmox", "Proxmox"],
  ["docker", "Docker"], ["wsl", "WSL"], ["gpu", "GPU"], ["slurm", "Slurm"],
];
const providerFor: Partial<Record<NavigationKey,string[]>> = { proxmox:["proxmox","hardware"], docker:["docker"], wsl:["windows_wsl"], gpu:["nvidia"], slurm:["slurm"] };

export function App() {
  const data = useDiskyData();
  return <div className="app-shell">
    <header><div><strong>Disky</strong><span>Infrastructure</span></div><LiveStatus updatedAt={data.updatedAt} fetching={data.fetching} error={data.error} /></header>
    <nav aria-label="Disky sections">{navigation.map(([key,label]) => <NavLink key={key} to={`/${key}`}>{label}</NavLink>)}</nav>
    {data.error && data.snapshots.length > 0 && <div className="stale-banner">Refresh failed. Showing the last successful infrastructure state.</div>}
    <main><Routes>
      <Route path="/overview" element={<OverviewPage snapshots={data.snapshots} loading={data.loading} />} />
      <Route path="/storage" element={<ResourceWorkspace title="Storage" snapshots={data.snapshots} include={isStorage} />} />
      <Route path="/network" element={<ResourceWorkspace title="Network" snapshots={data.snapshots} include={isNetwork} />} />
      {(["proxmox","docker","wsl","gpu","slurm"] as NavigationKey[]).map((key) => <Route key={key} path={`/${key}`} element={<ProviderWorkspace view={key} snapshots={data.snapshots} />} />)}
      <Route path="/alerts" element={<AlertsPage/>}/><Route path="/actions" element={<ActionsPage/>}/><Route path="/settings" element={<SettingsPage/>}/>
      <Route path="*" element={<Navigate to="/overview" replace />} />
    </Routes></main>
  </div>;
}

function AlertsPage(){const client=useQueryClient();const alerts=useQuery({queryKey:["disky","alerts"],queryFn:diskyApi.alerts});const update=useMutation({mutationFn:({id,action,until}:{id:string;action:string;until?:string})=>diskyApi.updateAlert(id,action,until),onSuccess:()=>client.invalidateQueries({queryKey:["disky","alerts"]})});return <section><Title title="Alerts" subtitle="Acknowledge, silence and resolve infrastructure alerts."/><Summary cards={[["Active",(alerts.data||[]).filter(a=>a.status==="active").length],["Acknowledged",(alerts.data||[]).filter(a=>a.status==="acknowledged").length],["Silenced",(alerts.data||[]).filter(a=>a.status==="silenced").length],["Resolved",(alerts.data||[]).filter(a=>a.status==="resolved").length]]}/><div className="operation-list">{(alerts.data||[]).map(alert=><article className={`operation-card ${alert.severity}`} key={alert.id}><div><strong>{alert.message}</strong><span>{alert.resource_name||alert.resource_id||alert.provider_instance} · {alert.status}</span></div><div className="actions">{alert.status!=="resolved"&&<><button onClick={()=>update.mutate({id:alert.id,action:"acknowledge"})}>Acknowledge</button><button onClick={()=>update.mutate({id:alert.id,action:"silence",until:new Date(Date.now()+3600_000).toISOString()})}>Silence 1h</button><button onClick={()=>update.mutate({id:alert.id,action:"resolve"})}>Resolve</button></>}</div></article>)}{!alerts.isPending&&!alerts.data?.length&&<PageState title="No alerts."/>}</div></section>}
function ActionsPage(){const actions=useQuery({queryKey:["disky","actions"],queryFn:diskyApi.actions,refetchInterval:10_000});return <section><Title title="Actions" subtitle="Durable audit history for allowlisted infrastructure operations."/><div className="operation-list">{(actions.data||[]).map((action,index)=><article className="operation-card" key={action.id||action.task_id||index}><div><strong>{action.action} · {action.resource_name||action.resource_id}</strong><span>{action.status} · {action.requested_by||"unknown"} · {new Date(action.requested_at).toLocaleString()}</span>{action.error&&<span>{action.error}</span>}</div></article>)}{!actions.isPending&&!actions.data?.length&&<PageState title="No Disky actions have been submitted."/>}</div></section>}
function SettingsPage(){const client=useQueryClient();const settings=useQuery({queryKey:["disky","settings"],queryFn:diskyApi.settings});const bindings=useQuery({queryKey:["disky","bindings"],queryFn:diskyApi.bindings});const save=useMutation({mutationFn:diskyApi.updateSettings,onSuccess:()=>client.invalidateQueries({queryKey:["disky","settings"]})});const remove=useMutation({mutationFn:diskyApi.deleteBinding,onSuccess:()=>client.invalidateQueries({queryKey:["disky","bindings"]})});if(!settings.data)return <PageState title="Loading settings…"/>;const value=settings.data;return <section><Title title="Settings" subtitle="Persistent runtime, safety controls and resource identity bindings."/><div className="settings-form"><label>Snapshot TTL (seconds)<input type="number" min="30" max="86400" defaultValue={value.default_ttl_seconds} onBlur={e=>save.mutate({default_ttl_seconds:Number(e.target.value)})}/></label><label>Memory warning (%)<input type="number" min="1" max="99" defaultValue={value.container_memory_warning_percent} onBlur={e=>save.mutate({container_memory_warning_percent:Number(e.target.value)})}/></label><label>Memory critical (%)<input type="number" min="2" max="100" defaultValue={value.container_memory_critical_percent} onBlur={e=>save.mutate({container_memory_critical_percent:Number(e.target.value)})}/></label><label className="switch"><input type="checkbox" checked={value.patrol_enabled} onChange={e=>save.mutate({patrol_enabled:e.target.checked})}/>Enable Patrol</label><label className="switch"><input type="checkbox" checked={value.container_actions_enabled} onChange={e=>save.mutate({container_actions_enabled:e.target.checked})}/>Enable container actions</label></div><section className="table-panel"><div className="table-heading"><h2>Resource bindings <b>{bindings.data?.length||0}</b></h2></div><div className="operation-list bindings">{(bindings.data||[]).map(binding=><article className="operation-card" key={binding.id}><div><strong>{binding.provider} / {binding.provider_instance}</strong><span>{binding.resource_id} → {binding.target_client_uuid}</span></div><button onClick={()=>remove.mutate(binding.id)}>Remove</button></article>)}{!bindings.data?.length&&<PageState title="No resource bindings configured."/>}</div></section></section>}

function useDiskyData() {
  const summaries = useQuery({ queryKey:["disky","summaries"], queryFn:diskyApi.summaries });
  const snapshotQueries = useQueries({ queries:(summaries.data || []).filter((item) => !item.stale).map((summary) => ({ queryKey:["disky","snapshot",scopeKey(summary)], queryFn:() => diskyApi.snapshot(summary), refetchInterval:20_000, placeholderData:(previous:Snapshot|undefined) => previous })) });
  const bindings = useQuery({ queryKey:["disky","bindings"], queryFn:diskyApi.bindings });
  const snapshots = snapshotQueries.flatMap((query) => query.data ? [query.data] : []);
  const errors = [summaries.error, bindings.error, ...snapshotQueries.map((query) => query.error)].filter(Boolean) as Error[];
  return { snapshots:applyBindings(snapshots,bindings.data||[]), loading:summaries.isPending || snapshotQueries.some((query) => query.isPending), fetching:summaries.isFetching || snapshotQueries.some((query) => query.isFetching), error:errors[0] || null, updatedAt:Math.max(summaries.dataUpdatedAt, ...snapshotQueries.map((query) => query.dataUpdatedAt), 0) };
}

function OverviewPage({ snapshots, loading }:{ snapshots:Snapshot[]; loading:boolean }) {
  if (loading && !snapshots.length) return <PageState title="Loading infrastructure…" />;
  const model = infrastructureModel(snapshots); const diagnostics = resources(snapshots).filter((item) => item.resource.type === "provider.diagnostic");
  return <section><Title title="Overview" subtitle="Nodes, workloads and infrastructure health." /><Summary cards={[["Nodes",model.nodes.length],["Workloads",model.workloads.length],["Healthy",model.workloads.filter((item) => health(item.resource.status)==="good").length],["Attention",model.workloads.filter((item) => health(item.resource.status)==="warn").length],["Offline",model.workloads.filter((item) => health(item.resource.status)==="bad").length],["Collection issues",diagnostics.length]]} />
    {diagnostics.length > 0 && <DiagnosticNotice count={diagnostics.length} />}
    <ResourceTable title="Nodes" items={model.nodes} columns="node" /><ResourceTable title="Workloads" items={model.workloads} columns="workload" />
  </section>;
}

function ProviderWorkspace({ view,snapshots }:{ view:NavigationKey;snapshots:Snapshot[] }) {
  const selected = snapshots.filter((snapshot) => providerFor[view]?.includes(snapshot.provider));
  const items = resources(selected).filter(({resource}) => resource.type !== "provider.diagnostic");
  const diagnostics = resources(selected).filter(({resource}) => resource.type === "provider.diagnostic");
  return <section><Title title={navigation.find(([key]) => key===view)?.[1] || view} subtitle={`${items.length} current resources from ${selected.length} provider scope${selected.length===1?"":"s"}.`} />
    <Summary cards={summaryFor(view,items)} />{diagnostics.length>0 && <DiagnosticNotice count={diagnostics.length} />}<ResourceTable title="Resources" items={items} columns="resource" />
  </section>;
}

function ResourceWorkspace({title,snapshots,include}:{title:string;snapshots:Snapshot[];include:(resource:Resource)=>boolean}) {
  const items=resources(snapshots).filter(({resource})=>include(resource));
  return <section><Title title={title} subtitle={`Cross-provider ${title.toLowerCase()} inventory.`}/><Summary cards={[["Resources",items.length],["Healthy",items.filter(({resource})=>health(resource.status)==="good").length],["Attention",items.filter(({resource})=>health(resource.status)==="warn").length],["Offline",items.filter(({resource})=>health(resource.status)==="bad").length]]}/><ResourceTable title={title} items={items} columns="resource" /></section>;
}

type Item={snapshot:Snapshot;resource:Resource;site:string;parent?:string};
function ResourceTable({title,items,columns}:{title:string;items:Item[];columns:"node"|"workload"|"resource"}) {
  const [search,setSearch]=useState(""); const [open,setOpen]=useState(new Set<string>());
  const visible=items.filter((item)=>`${item.resource.name||""} ${item.resource.id} ${item.resource.type} ${item.site}`.toLowerCase().includes(search.toLowerCase()));
  const labels=columns==="node"?["Node","Type","Site","CPU","Memory","Disk","Temperature","Uptime"]:columns==="workload"?["Workload","Type","Parent","CPU","Memory","Disk","Network","Uptime","State"]:["Resource","Type","Source","Status","Details"];
  return <section className="table-panel"><div className="table-heading"><div><h2>{title}<b>{visible.length}</b></h2></div><input type="search" placeholder={`Search ${title.toLowerCase()}`} value={search} onChange={(event)=>setSearch(event.target.value)}/></div>{visible.length===0?<PageState title={`No ${title.toLowerCase()} found.`}/>:<div className="table-scroll"><table><thead><tr><th aria-label="Expand"/>{labels.map((label)=><th key={label}>{label}</th>)}</tr></thead><tbody>{visible.map((item)=>{const key=item.snapshot.source_client_uuid+"\0"+item.resource.id;const expanded=open.has(key);return <><tr key={key}><td><button className={`chevron ${expanded?"open":""}`} onClick={()=>setOpen(toggle(open,key))} aria-expanded={expanded}>›</button></td>{cells(item,columns)}</tr>{expanded&&<tr key={`${key}:detail`} className="detail"><td/><td colSpan={labels.length}><Detail item={item}/></td></tr>}</>})}</tbody></table></div>}</section>;
}

function cells(item:Item,columns:"node"|"workload"|"resource") { const {resource,snapshot}=item,m=resource.metrics||{},a=resource.attributes||{}; const name=<td><strong>{resource.name||resource.id}</strong><small>{resource.id}</small></td>; if(columns==="resource")return <>{name}<td>{friendlyType(resource.type)}</td><td>{snapshot.provider_instance}</td><td><Status value={resource.status}/></td><td>{Object.keys(m).length} metrics</td></>; const cpu=percent(metric(m,"cpu.percent",metric(m,"cpu.ratio")*100)); const memory=ratio(metric(m,"memory.used_bytes"),metric(m,"memory.total_bytes",Number(a.max_memory_bytes)));const disk=ratio(metric(m,"disk.used_bytes"),metric(m,"disk.total_bytes",Number(a.max_disk_bytes)));const uptime=duration(metric(m,"uptime.seconds",Number(a.uptime_seconds))); if(columns==="node")return <>{name}<td>{nodeType(resource.type)}</td><td>{item.site}</td><td>{cpu}</td><td>{memory}</td><td>{disk}</td><td>{temperature(m)}</td><td>{uptime}</td></>;return <>{name}<td>{workloadType(resource.type)}</td><td>{item.parent||item.site}</td><td>{cpu}</td><td>{memory}</td><td>{disk}</td><td>{network(m)}</td><td>{uptime}</td><td><Status value={resource.status}/></td></>; }

function Detail({item}:{item:Item}) { return <div className="detail-grid"><div><h3>Attributes</h3><KeyValues value={item.resource.attributes}/></div><div><h3>Metrics</h3><KeyValues value={item.resource.metrics}/></div><div><h3>Labels</h3><KeyValues value={item.resource.labels}/></div></div>; }
function KeyValues({value}:{value?:Record<string,unknown>}) { const entries=Object.entries(value||{});return entries.length?<dl>{entries.map(([key,item])=><div key={key}><dt>{key}</dt><dd>{formatValue(item)}</dd></div>)}</dl>:<span className="muted">No data</span>; }
function Summary({cards}:{cards:Array<[string,number|string]>}){return <div className="cards">{cards.map(([label,value])=><article key={label}><span>{label}</span><strong>{typeof value==="number"?value.toLocaleString():value}</strong></article>)}</div>}
function DiagnosticNotice({count}:{count:number}){return <div className="diagnostic"><strong>{count} collection issue{count===1?"":"s"}</strong><span>Some optional data is unavailable. Existing values are not converted to zero.</span></div>}
function Title({title,subtitle}:{title:string;subtitle:string}){return <div className="title"><div><h1>{title}</h1><p>{subtitle}</p></div></div>}
function LiveStatus({updatedAt,fetching,error}:{updatedAt:number;fetching:boolean;error:Error|null}){const state=error?"Stale":fetching?"Refreshing":"Live";return <div className={`live ${error?"warn":""}`} title={error?.message}><i/>{state}{updatedAt>0&&<small>{new Date(updatedAt).toLocaleTimeString()}</small>}</div>}
function Status({value}:{value?:string}){return <span className={`status ${health(value)}`}>{value||"unknown"}</span>}
function PageState({title,detail}:{title:string;detail?:string}){return <div className="page-state"><strong>{title}</strong>{detail&&<span>{detail}</span>}</div>}

function resources(snapshots:Snapshot[]):Item[]{return snapshots.flatMap(snapshot=>snapshot.resources.map(resource=>({snapshot,resource,site:snapshot.provider_instance,parent:parentName(snapshot,resource)})))}
function infrastructureModel(snapshots:Snapshot[]){const all=resources(snapshots);return{nodes:all.filter(({resource})=>["proxmox.node","docker.engine"].includes(resource.type)),workloads:all.filter(({resource})=>["proxmox.qemu","proxmox.lxc","docker.container","docker.compose.project","docker.swarm.stack","docker.swarm.service","windows.wsl"].includes(resource.type)&&!orchestrationChild(resource))}}
function parentName(snapshot:Snapshot,resource:Resource){const id=String(resource.attributes?.parent_resource_id||"");return snapshot.resources.find(item=>item.id===id)?.name||id||snapshot.provider_instance}
function orchestrationChild(resource:Resource){return resource.type==="docker.container"&&Boolean(resource.attributes?.compose_project||resource.attributes?.swarm_service_id)}
function isStorage(resource:Resource){return ["proxmox.storage","proxmox.physical_disk","proxmox.zfs_pool","proxmox.virtual_disk","docker.volume","docker.image"].includes(resource.type)}
function isNetwork(resource:Resource){return ["proxmox.network.interface","proxmox.virtual_nic","docker.network"].includes(resource.type)}
function summaryFor(view:NavigationKey,items:Item[]):Array<[string,number|string]>{const count=(type:string)=>items.filter(({resource})=>resource.type===type).length;if(view==="proxmox")return [["Nodes",count("proxmox.node")],["VM",count("proxmox.qemu")],["LXC",count("proxmox.lxc")],["Storage",count("proxmox.storage")],["Physical disks",count("proxmox.physical_disk")]];if(view==="docker")return [["Hosts",count("docker.engine")],["Containers",count("docker.container")],["Compose",count("docker.compose.project")],["Swarm",count("docker.swarm.service")],["Volumes",count("docker.volume")]];return [["Resources",items.length],["Healthy",items.filter(({resource})=>health(resource.status)==="good").length],["Attention",items.filter(({resource})=>health(resource.status)==="warn").length],["Offline",items.filter(({resource})=>health(resource.status)==="bad").length]]}
function scopeKey(summary:SnapshotSummary){return `${summary.source_client_uuid}\0${summary.provider}\0${summary.provider_instance}`}
function toggle(source:Set<string>,key:string){const next=new Set(source);next.has(key)?next.delete(key):next.add(key);return next}
function health(value?:string){const status=String(value||"unknown").toLowerCase();if(["running","active","ready","available","healthy","online","complete","completed","allocated","ok","passed"].includes(status))return"good";if(["paused","pending","preparing","starting","unknown","mixed","degraded","warning","stopped"].includes(status))return"warn";return"bad"}
function metric(metrics:Record<string,number>,key:string,fallback=NaN){const value=Number(metrics[key]);return Number.isFinite(value)?value:fallback}
function percent(value:number){return Number.isFinite(value)?`${value.toFixed(value>=10?0:1)}%`:"—"}
function ratio(used:number,total:number){return Number.isFinite(used)&&Number.isFinite(total)&&total>0?`${formatBytes(used)} / ${formatBytes(total)} · ${percent(used/total*100)}`:"—"}
function formatBytes(value:number){if(!Number.isFinite(value)||value<0)return"—";const units=["B","KiB","MiB","GiB","TiB"];let size=value,index=0;while(size>=1024&&index<units.length-1){size/=1024;index++}return`${size.toFixed(size>=10||index===0?0:1)} ${units[index]}`}
function duration(value:number){if(!Number.isFinite(value)||value<0)return"—";const days=Math.floor(value/86400),hours=Math.floor(value%86400/3600),minutes=Math.floor(value%3600/60);return days?`${days}d ${hours}h`:hours?`${hours}h ${minutes}m`:`${minutes}m`}
function network(m:Record<string,number>){const rx=metric(m,"network.rx_bytes"),tx=metric(m,"network.tx_bytes");return Number.isFinite(rx)||Number.isFinite(tx)?`↓ ${formatBytes(rx)} · ↑ ${formatBytes(tx)}`:"—"}
function temperature(m:Record<string,number>){const values=[metric(m,"temperature.cpu_package_celsius"),metric(m,"temperature.max_celsius"),metric(m,"temperature.celsius")].filter(Number.isFinite);return values.length?`${Math.max(...values).toFixed(0)}°C`:"—"}
function friendlyType(type:string){return type.split(".").slice(1).join(" ").replace(/_/g," ")||type}
function nodeType(type:string){return type==="proxmox.node"?"Proxmox":"Docker"}
function workloadType(type:string){return({"proxmox.qemu":"VM","proxmox.lxc":"LXC","docker.container":"Container","docker.compose.project":"Compose","docker.swarm.stack":"Swarm","docker.swarm.service":"Swarm","windows.wsl":"WSL"} as Record<string,string>)[type]||friendlyType(type)}
function formatValue(value:unknown){if(value===null||value===undefined)return"—";if(typeof value==="object")return JSON.stringify(value);return String(value)}
function applyBindings(snapshots:Snapshot[],bindings:Binding[]){if(!bindings.length)return snapshots;const map=new Map(bindings.map(item=>[[item.source_client_uuid,item.provider,item.provider_instance,item.resource_id].join("\0"),item.target_client_uuid]));return snapshots.map(snapshot=>({...snapshot,resources:snapshot.resources.map(resource=>{const target=map.get([snapshot.source_client_uuid,snapshot.provider,snapshot.provider_instance,resource.id].join("\0"));return target?{...resource,attributes:{...(resource.attributes||{}),bound_client_uuid:target}}:resource})}))}
