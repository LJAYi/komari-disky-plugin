# Design QA — operations pages, Docker actions, and row details

## Evidence

- Source visual truth:
  - `/var/folders/dp/xg5v2vjd2pgfhdzl59vbwp0m0000gn/T/codex-clipboard-075c65c4-221e-438d-b198-ff4a2a3fb879.png` — Alerts overview.
  - `/var/folders/dp/xg5v2vjd2pgfhdzl59vbwp0m0000gn/T/codex-clipboard-e9d6e1f7-ed8d-4545-9e3a-32671a82ccca.png` — Alert history.
  - `/var/folders/dp/xg5v2vjd2pgfhdzl59vbwp0m0000gn/T/codex-clipboard-2b512cbe-0ed8-4e43-868c-06b39f0b6a2a.png` — Actions.
  - `/var/folders/dp/xg5v2vjd2pgfhdzl59vbwp0m0000gn/T/codex-clipboard-fecd01fb-2aaa-4b82-886a-c9935636593c.png` — Patrol.
  - `/var/folders/dp/xg5v2vjd2pgfhdzl59vbwp0m0000gn/T/codex-clipboard-c052538b-2818-4333-89b1-c2522787af5c.png` — Docker host bars and actions.
- Browser-rendered implementation:
  - `design-qa/docker-overview-2026-08-09.png`
  - `design-qa/alerts-overview-2026-08-09.png`
- Same-input comparison boards (source left, implementation right):
  - `design-qa/compare-docker-overview.png`
  - `design-qa/compare-alerts-overview.png`
- Test URL: `https://komari14-test-161-153-118-25.sslip.io/api/plugin/disky/pages/`
- Browser CSS viewport: 1280 × 720, DPR 1, light theme, authenticated Komari 1.4.1 test environment.

## Findings

No actionable P0, P1, or P2 differences remain for the requested scope.

- Shell and navigation: provider navigation stays on the left; Alerts, Actions, Patrol, and Settings are available on the right and switch to dedicated pages.
- Docker system identity: verbose OS strings are reduced to a concise OS family chip. Full details remain in the expanded row.
- Metric bars: CPU, memory, and disk now share one full-width bar treatment. Percent and capacity text no longer overlap at the 1280px embedded viewport.
- Container actions: the action column remains visible at the common embedded width. Start/Stop/Restart controls are backed by the plugin action route and render disabled while the safety setting is off.
- Details: Docker Containers, Compose, Swarm, Images, Storage, and Networks use a leading chevron and inline detail surface. No trailing View/Details column remains.
- Chevron alignment: measured center Y equals the containing cell center before and after expansion; rotation uses the element center.
- Alerts: Overview and History are functional and display real active/resolved alert state. The test snapshot currently has zero alerts, so the empty state is expected.
- Actions: Open and History are functional and show only Disky-tagged Komari tasks.
- Patrol: Run Patrol performs a real POST and refreshes watch-only health results.
- Settings: shows only Disky-owned controls and links to Komari plugin administration; it does not duplicate account or global notification settings.

## Interactions tested

- Switched through all seven Docker tabs.
- Confirmed every Docker inventory table has leading chevrons and no trailing View/Details header.
- Expanded a Docker row and confirmed its inline detail row became visible.
- Measured the chevron center before and after expansion; it remained centered while rotating 90 degrees.
- Confirmed the Actions column is visible at 1280px and memory labels do not overlap capacity text.
- Opened Alerts Overview/History and Actions Open/History.
- Ran Patrol and confirmed its timestamp/result content refreshed.
- Opened Settings and confirmed TTL, Patrol, action safety, and memory thresholds match managed plugin configuration.
- Confirmed container action buttons are disabled while `container_actions_enabled=false`.
- Checked browser warning/error logs after all interactions: none.

## Automated verification

- `npm test`: 44 passed.
- `npm run typecheck`: passed.
- Inline page JavaScript parse: passed.
- `npm run artifact`: package verification passed before test deployment.
- Test-only Dokploy compose recreated with Komari 1.4.1; production was not changed.

## Comparison history

1. Initial state lacked operations pages, had no real container action path, retained ineffective trailing View controls in Docker sub-tabs, used verbose host system strings, and allowed metric text to collide.
2. Added real admin-only plugin endpoints for alert history, task-backed actions, patrol, and managed settings. Added the corresponding UI surfaces.
3. Converted every Docker resource table to the shared expandable-row model and centered the chevron rotation box.
4. Browser QA found Actions outside the initial viewport and capacity text collisions. Column widths and metric-bar layout were adjusted and re-tested.
5. Final browser validation confirmed all requested interactions, no console errors, centered chevrons, visible actions, and safe disabled controls in the test environment.

final result: passed
