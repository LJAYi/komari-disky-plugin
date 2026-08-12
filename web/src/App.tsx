import { useQuery } from "@tanstack/react-query";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import { diskyApi } from "./api";
import type { NavigationKey } from "./domain";

const navigation: Array<[NavigationKey, string]> = [
  ["overview", "Overview"], ["storage", "Storage"], ["network", "Network"], ["proxmox", "Proxmox"],
  ["docker", "Docker"], ["wsl", "WSL"], ["gpu", "GPU"], ["slurm", "Slurm"],
];

export function App() {
  const overview = useQuery({ queryKey: ["disky", "overview"], queryFn: diskyApi.overview });
  return <div className="app-shell">
    <header><div><strong>Disky</strong><span>Infrastructure</span></div><LiveStatus updatedAt={overview.dataUpdatedAt} fetching={overview.isFetching} error={overview.error} /></header>
    <nav aria-label="Disky sections">{navigation.map(([key, label]) => <NavLink key={key} to={`/${key}`}>{label}</NavLink>)}</nav>
    <main><Routes>
      <Route path="/overview" element={<OverviewPage query={overview} />} />
      {navigation.slice(1).map(([key, label]) => <Route key={key} path={`/${key}`} element={<Placeholder title={label} />} />)}
      <Route path="*" element={<Navigate to="/overview" replace />} />
    </Routes></main>
  </div>;
}

function LiveStatus({ updatedAt, fetching, error }: { updatedAt: number; fetching: boolean; error: Error | null }) {
  const state = error ? "Stale" : fetching ? "Refreshing" : "Live";
  return <div className={`live ${error ? "warn" : ""}`}><i />{state}{updatedAt > 0 && <small>{new Date(updatedAt).toLocaleTimeString()}</small>}</div>;
}

function OverviewPage({ query }: { query: ReturnType<typeof useQuery<Awaited<ReturnType<typeof diskyApi.overview>>, Error>> }) {
  if (query.isPending) return <PageState title="Loading infrastructure…" />;
  if (!query.data) return <PageState title="Infrastructure unavailable" detail={query.error?.message} />;
  const cards: Array<[string, number]> = [["Clients", query.data.clients], ["Providers", query.data.providers], ["Resources", query.data.resources], ["Relationships", query.data.relationships], ["Snapshots", query.data.snapshots], ["Stale", query.data.stale]];
  return <section><div className="title"><div><h1>Overview</h1><p>Nodes, workloads and infrastructure health.</p></div></div>{query.error && <div className="stale-banner">Refresh failed. Showing the last successful result.</div>}<div className="cards">{cards.map(([label, value]) => <article key={label}><span>{label}</span><strong>{value.toLocaleString()}</strong></article>)}</div><div className="migration"><strong>React migration preview</strong><p>The current production workspaces remain available in the legacy page while each view reaches feature parity.</p></div></section>;
}

function Placeholder({ title }: { title: string }) { return <section><div className="title"><div><h1>{title}</h1><p>This workspace will migrate without changing the navigation structure.</p></div></div><div className="migration">Continue using the legacy page for the full {title} workspace during v0.2.0 development.</div></section>; }
function PageState({ title, detail }: { title: string; detail?: string }) { return <div className="page-state"><strong>{title}</strong>{detail && <span>{detail}</span>}</div>; }
