# Komari Disky Plugin scope

## Product boundary

Komari Disky Plugin is the infrastructure resource layer for Komari. Komari
Core remains authoritative for clients, authentication, online state, host
metrics, native history, notifications, tasks, and terminals. Disky Agent
collects host metrics and nearby resource snapshots. Disky Plugin receives and
projects those snapshots into topology, health, history, audited operations,
and dedicated resource pages.

Disky Plugin does not replace the Komari server, Agent protocol, metric store,
or authentication system. It does not collect resources from the server, open
SSH connections, execute arbitrary commands, or require a Komari theme.

## Web navigation

The top-level navigation remains:

1. Overview
2. Storage
3. Network
4. Proxmox
5. Docker
6. WSL
7. GPU
8. Slurm

Provider-specific entries may later be hidden when their resources are absent
or when the aggregate pages cover the normal workflow. Their data and detail
routes remain available for diagnosis.

## v0.2.0 production milestone

- persistent resource-to-Komari-client bindings;
- persistent, validated runtime settings;
- consistent provider diagnostics and unavailable data states;
- alert acknowledgement, silence, and resolution lifecycle;
- allowlisted actions with durable audit records;
- migration, backup, restore, and upgrade compatibility tests;
- React web application with the legacy page retained during migration;
- validation on the Komari test installation before production rollout.

No new provider is part of v0.2.0.
