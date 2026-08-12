# Disky web architecture

The Disky web application uses React and TypeScript and is built as static
assets inside the plugin package. It uses hash routing because Komari owns the
outer plugin page URL and does not provide SPA history fallback routes.

The web layer is split into reusable boundaries:

- `web/domain`: framework-independent resource, binding, health, and settings
  types suitable for reuse by a future mobile application or Komari Web;
- `web/api`: authenticated HTTP client and query definitions;
- `web/app`: routing, navigation, refresh policy, and application shell;
- `web/features`: provider and aggregate workspaces;
- `web/components`: shared tables, filters, metric bars, trends, status, and
  disclosure controls.

Server data is refreshed in the background. A failed refresh preserves the
last successful result and marks it stale. URL state owns navigation and
filters; local component state owns disclosures and drawers. Resource identity
always uses stable IDs rather than row indexes or display names.

The current `pages/index.html` remains the default page during the migration.
The React build is initially exposed as `pages/react.html`. It becomes the
default only after feature parity and test-environment acceptance.
