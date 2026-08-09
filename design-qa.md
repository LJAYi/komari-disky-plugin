# Design QA — detail affordances and shell alignment

## Evidence

- Source visual truth:
  - `/var/folders/dp/xg5v2vjd2pgfhdzl59vbwp0m0000gn/T/codex-clipboard-1746a464-91ed-4128-8859-aa02ee5ab3e6.png` (shell alignment)
  - `/var/folders/dp/xg5v2vjd2pgfhdzl59vbwp0m0000gn/T/codex-clipboard-956e5dfc-fd3e-498b-bfd0-678bde2c76d0.png` (Docker tabs)
  - `/var/folders/dp/xg5v2vjd2pgfhdzl59vbwp0m0000gn/T/codex-clipboard-61a0b87a-7cf1-4cb1-a3b0-2c8e0dad1721.png` (Proxmox detail controls)
  - `/var/folders/dp/xg5v2vjd2pgfhdzl59vbwp0m0000gn/T/codex-clipboard-2e6ebd76-a077-4e74-b37c-e9ddcffcd7bd.png` (GPU detail controls)
  - `/var/folders/dp/xg5v2vjd2pgfhdzl59vbwp0m0000gn/T/codex-clipboard-fb71102e-f9b6-471e-9141-c8ea636402bc.png` (WSL detail controls)
  - `/var/folders/dp/xg5v2vjd2pgfhdzl59vbwp0m0000gn/T/codex-clipboard-55d08dde-ef4b-480f-999d-5025ad3d9165.png` (Slurm detail controls)
- Browser-rendered implementation:
  - `/Users/ljayi/Documents/ChatGPT/Github/disky-ui-detail-qa-2026-08-09/01-docker-overview-after.png`
  - `/Users/ljayi/Documents/ChatGPT/Github/disky-ui-detail-qa-2026-08-09/02-docker-containers-after.png`
  - `/Users/ljayi/Documents/ChatGPT/Github/disky-ui-detail-qa-2026-08-09/06-proxmox-collapsed.jpg`
  - `/Users/ljayi/Documents/ChatGPT/Github/disky-ui-detail-qa-2026-08-09/07-gpu-collapsed.jpg`
  - `/Users/ljayi/Documents/ChatGPT/Github/disky-ui-detail-qa-2026-08-09/08-wsl-collapsed.jpg`
  - `/Users/ljayi/Documents/ChatGPT/Github/disky-ui-detail-qa-2026-08-09/09-slurm-collapsed.jpg`
  - `/Users/ljayi/Documents/ChatGPT/Github/disky-ui-detail-qa-2026-08-09/03-gpu-expanded-viewport.jpg`
  - `/Users/ljayi/Documents/ChatGPT/Github/disky-ui-detail-qa-2026-08-09/04-wsl-expanded-viewport.jpg`
  - `/Users/ljayi/Documents/ChatGPT/Github/disky-ui-detail-qa-2026-08-09/05-slurm-expanded-viewport.jpg`
- Same-input comparison boards (left source, right implementation):
  - `/Users/ljayi/Documents/ChatGPT/Github/disky-ui-detail-qa-2026-08-09/compare-docker.jpg`
  - `/Users/ljayi/Documents/ChatGPT/Github/disky-ui-detail-qa-2026-08-09/compare-proxmox.jpg`
  - `/Users/ljayi/Documents/ChatGPT/Github/disky-ui-detail-qa-2026-08-09/compare-gpu.jpg`
  - `/Users/ljayi/Documents/ChatGPT/Github/disky-ui-detail-qa-2026-08-09/compare-wsl.jpg`
  - `/Users/ljayi/Documents/ChatGPT/Github/disky-ui-detail-qa-2026-08-09/compare-slurm.jpg`
- Test URL: `https://komari14-test-161-153-118-25.sslip.io/api/plugin/disky/pages/`
- Browser CSS viewport: 1423 × 805, device pixel ratio 1.
- Source images: 1423 × 805 pixels. Browser screenshots: 1408 × 797 pixels because the in-app browser capture excludes its reserved rails; comparison boards normalize both sides to 700 × 396 pixels.
- State: light theme, live integration data, authenticated test Komari 1.4.1 environment.

## Findings

No actionable P0, P1, or P2 differences remain for the requested scope.

- Fonts and typography: the existing Disky/Pulse type scale, weights, labels, and dense-table hierarchy remain unchanged and consistent across the compared views.
- Spacing and layout rhythm: header and workspace share the same horizontal content edges. Browser measurements were 30.921875/1377.078125 for the header and 30.90625/1377.078125 for the workspace (sub-pixel rounding only).
- Colors and visual tokens: no palette changes were introduced; active tabs, borders, status colors, and surfaces continue using the existing Pulse-inspired tokens.
- Image quality and asset fidelity: these screens contain no product imagery. Existing icon assets and CSS-driven table affordances remain sharp at DPR 1.
- Copy and content: resource labels and table data are preserved. Only redundant `Details`/`View` labels were removed as requested.
- Docker behavior: Overview shows Hosts plus Containers; Containers omits Hosts and shows the container workspace only.
- Detail behavior: Proxmox and GPU retain the leading chevron and no longer render a trailing View column. WSL and Slurm now use the same leading-chevron pattern and render inline Identity/Attributes/Metrics details.

## Primary interactions tested

- Switched between Docker Overview and Containers and confirmed distinct content.
- Expanded a Proxmox resource and confirmed the inline detail panel appeared.
- Expanded a GPU row and confirmed one inline detail panel appeared.
- Expanded the WSL row and confirmed Identity/Attributes content appeared.
- Expanded Slurm Cluster, Partition, and Job rows independently and confirmed three inline detail panels appeared.
- Confirmed there is no exact `View` text and no trailing `Details` header on Proxmox, GPU, WSL, or Slurm.
- Checked browser warning and error logs: none.

## Comparison history

1. Initial evidence showed the app header wider than the lower workspace, Docker Overview and Containers sharing the same host section, redundant trailing View columns on Proxmox/GPU, and non-functional WSL/Slurm View controls.
2. The implementation introduced shared shell width/gutter tokens, separated Docker tab rendering, removed redundant trailing detail columns, and converted WSL/Slurm rows to the existing expandable-row interaction.
3. Post-fix browser evidence confirmed exact shell alignment, distinct Docker tabs, functional chevrons on all requested providers, working inline detail surfaces, and an empty browser warning/error log.

Focused comparisons were necessary for each dense table because the changed affordances are small. The five comparison boards above show the relevant first/last columns and shell edges at equal normalized size; expanded-state screenshots separately verify the new inline surfaces.

## Follow-up polish

No P3 follow-up is required for this request.

final result: passed
