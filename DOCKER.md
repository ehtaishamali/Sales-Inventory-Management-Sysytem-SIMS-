# Running SIMS with Docker Compose

SIMS keeps its current React/Vite frontend, Express/tRPC backend, Drizzle schema,
and MySQL database. Compose builds the frontend as static files served by Nginx,
runs the existing Node server as the backend, and runs MySQL 8.4 as a separate
service. The browser calls `/api/...` on the same origin; Nginx forwards those
requests to the backend over a private Compose network.

## Requirements

- Docker Engine with the Compose plugin (`docker compose`), supported on Debian 13.
- Git/source checkout and outbound access to pull the Node, Nginx, and MySQL
  images and install the locked pnpm dependencies on the first build.

## Configure

```sh
cp .env.example .env
```

Replace all example secret values before starting. Use distinct, long random
values for `DB_PASSWORD`, `DB_ROOT_PASSWORD`, and `MANUS_JWT_SECRET`; hexadecimal
database passwords avoid URL-reserved characters in the existing
`DATABASE_URL` configuration. Keep `.env` private and out of source control.
`APP_PORT` chooses the host port (8080 by default). MySQL is not published on a
host port.

The app’s existing sign-in flow uses the Manus OAuth platform. Set
`MANUS_PROJECT_ID`, `MANUS_OAUTH_API_URL`, and `MANUS_OAUTH_PORTAL_URL` to the
values for the deployed Manus project to enable platform login. Optional
platform-backed features may also need `MANUS_API_URL`, `MANUS_API_KEY`, and
`MANUS_API_BROWSER_KEY`. Leave these empty only if those features are not used;
this Docker setup does not replace or emulate the platform services.

## Start and stop

```sh
docker compose up --build -d
docker compose ps
docker compose logs -f frontend backend db
```

Open `http://localhost:8080` (or the port configured in `.env`). Compose waits
for MySQL’s health check, starts the backend, applies the checked-in Drizzle
migrations, and then marks the backend healthy before starting Nginx.

```sh
docker compose stop       # stop while retaining containers and database data
docker compose start      # resume
docker compose down       # remove containers and networks; keep database data
```

To rebuild after source or configuration changes, run
`docker compose up --build -d`. `docker compose down -v` deletes the named MySQL
volume and all database data; use it only when a full reset is intended.

## Database setup and migrations

The MySQL image initializes the configured database and application user on the
first start. On every backend start, the entrypoint runs the installed Drizzle
migration CLI before starting the server. This applies the existing migration files in `drizzle/`;
the project currently has no seed script or seed data. Existing schema and
application data remain in the named `mysql_data` volume across container
rebuilds and `docker compose down`.

Create future schema migrations through the existing Drizzle workflow, review
the generated SQL, commit it, then rebuild/restart the backend. Do not use
`docker compose down -v` for routine deploys.

## Backup and restore

Write a logical SQL backup to the host:

```sh
docker compose exec -T db sh -c 'exec mysqldump -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"' > sims-backup.sql
```

Restore into the configured database (this applies SQL from the backup):

```sh
docker compose exec -T db sh -c 'exec mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"' < sims-backup.sql
```

Store backups securely and test restores separately. The named volume protects
against ordinary container replacement, but it is not a backup.

## Health checks and logs

`db` uses `mysqladmin ping`; `backend` checks `/api/health`; and `frontend`
checks Nginx on port 8080. Inspect service state with `docker compose ps` and
logs with `docker compose logs -f backend` (or another service name). Application
and migration output goes to container stdout/stderr for Docker log collection.

Only the frontend port is published. The backend and database are reachable by
service name on private Compose networks, and the frontend has no database
network or database environment variables. For access beyond a trusted local
host, terminate HTTPS at a maintained reverse proxy or load balancer in front
of the published frontend port.
