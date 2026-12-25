# SIMS — Sales & Inventory

React / Express / tRPC / Drizzle starter, adapted from the Sandbox web-db-user template.

- `pnpm dev`: development server; honors `PORT` (default 3000).
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` and `dist/public/`.
- `pnpm db:migrate`: apply checked-in migrations. `pnpm db:push`: generate and apply new schema changes.
- `pnpm check` / `pnpm test`: types and application tests.

Self-hosted email/password login and Docker deployment are documented in
[DOCKER.md](DOCKER.md). The first administrator is provisioned explicitly by
the server-side setup command; public registration is not enabled.

`server/_core/publicConfig.ts` exposes only named public runtime values. Private keys stay server-side. The platform serves managed `/manus-storage/` assets; the application does not register a second proxy.

Platform configuration is readable and editable through `webdev.config`. Default settings are initial values, not enforced constraints. The agent may modify the files, commands and configuration or follow the flexible guide for another stack.

For the Docker Compose deployment, see [DOCKER.md](DOCKER.md). It runs the
frontend, existing API server, and MySQL in separate containers.
# Sales-Inventory-Management-Sysytem-SIMS-
