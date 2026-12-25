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
values for `DB_PASSWORD`, `DB_ROOT_PASSWORD`, and `SIMS_SESSION_SECRET`; hexadecimal
database passwords avoid URL-reserved characters in the existing
`DATABASE_URL` configuration. Keep `.env` private and out of source control.
`APP_PORT` chooses the host port (8080 by default). MySQL is not published on a
host port.

Sign-in uses self-hosted email/password accounts. After the first start, create
the initial administrator using a strong password supplied interactively
through environment variables (do not put it in a committed file):

```sh
read -r -p 'Admin email: ' SIMS_ADMIN_EMAIL
read -r -s -p 'Admin password (12+ characters): ' SIMS_ADMIN_PASSWORD
printf '\n'
export SIMS_ADMIN_EMAIL SIMS_ADMIN_PASSWORD
SIMS_ADMIN_NAME='SIMS Administrator' docker compose run --rm \
  -e SIMS_ADMIN_EMAIL -e SIMS_ADMIN_PASSWORD -e SIMS_ADMIN_NAME \
  backend node dist/create-local-admin.js
unset SIMS_ADMIN_EMAIL SIMS_ADMIN_PASSWORD
```

The command refuses to overwrite an existing account. The application stores a
scrypt password hash, locks an account after five failed attempts for 15
minutes, and sets a 12-hour HTTP-only session cookie. Optional legacy platform
integrations may use `MANUS_PROJECT_ID`, `MANUS_OAUTH_API_URL`,
`MANUS_OAUTH_PORTAL_URL`, `MANUS_API_URL`, `MANUS_API_KEY`, and
`MANUS_API_BROWSER_KEY`; they are not required for SIMS sign-in.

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
