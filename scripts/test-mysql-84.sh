#!/bin/sh
set -eu

test_id="sims-mysql-test-$$"
network="${test_id}-network"
mysql_container="${test_id}-mysql"
mysql_root_password="sims_test_root"
mysql_user="sims_test_user"
mysql_password="sims_test_password"
image="sims-erp-backend:latest"

cleanup() {
  docker rm -f "$mysql_container" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
trap cleanup EXIT HUP INT TERM

docker compose build backend
docker network create "$network" >/dev/null
docker run -d \
  --name "$mysql_container" \
  --network "$network" \
  --network-alias mysql-test \
  --health-cmd="mysqladmin ping --silent -h 127.0.0.1 -uroot -p$mysql_root_password" \
  --health-interval=2s \
  --health-timeout=3s \
  --health-retries=60 \
  -e MYSQL_ROOT_PASSWORD="$mysql_root_password" \
  -e MYSQL_DATABASE=sims_test_bootstrap \
  -e MYSQL_USER="$mysql_user" \
  -e MYSQL_PASSWORD="$mysql_password" \
  mysql:8.4 --log-bin-trust-function-creators=1 >/dev/null

ready=0
for attempt in $(seq 1 60); do
  status=$(docker inspect --format '{{.State.Health.Status}}' "$mysql_container")
  if [ "$status" = "healthy" ]; then
    ready=1
    break
  fi
  if [ "$status" = "unhealthy" ]; then
    docker logs "$mysql_container"
    exit 1
  fi
  sleep 2
done
if [ "$ready" -ne 1 ]; then
  docker logs "$mysql_container"
  echo "Temporary MySQL 8.4 did not become ready." >&2
  exit 1
fi

docker exec "$mysql_container" mysql -uroot -p"$mysql_root_password" -e "
CREATE DATABASE sims_test_authorization;
CREATE DATABASE sims_test_safe_errors;
CREATE DATABASE sims_test_stock;
CREATE DATABASE sims_test_authentication;
CREATE DATABASE sims_test_accounting;
CREATE DATABASE sims_test_payments;
CREATE DATABASE sims_test_finalization;
CREATE DATABASE sims_test_fiscal_years;
CREATE DATABASE sims_test_user_management;
CREATE DATABASE sims_test_auth_actions;
CREATE DATABASE sims_test_auth_migration;
CREATE DATABASE sims_test_returns;
CREATE DATABASE sims_test_expenses;
CREATE DATABASE sims_test_account_transfers;
CREATE DATABASE sims_test_capital;
CREATE DATABASE sims_test_daybook_ops;
CREATE DATABASE sims_test_variants;
CREATE DATABASE sims_test_reports;
CREATE DATABASE sims_test_pos;
CREATE DATABASE sims_test_users_settings;
CREATE DATABASE sims_test_audit_log;
GRANT ALL PRIVILEGES ON sims_test_authorization.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_safe_errors.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_stock.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_authentication.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_accounting.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_payments.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_finalization.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_fiscal_years.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_user_management.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_auth_actions.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_auth_migration.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_returns.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_expenses.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_account_transfers.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_capital.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_daybook_ops.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_variants.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_reports.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_pos.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_users_settings.* TO '$mysql_user'@'%';
GRANT ALL PRIVILEGES ON sims_test_audit_log.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_stock.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_accounting.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_payments.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_finalization.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_fiscal_years.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_user_management.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_auth_actions.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_returns.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_expenses.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_account_transfers.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_capital.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_daybook_ops.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_variants.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_reports.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_pos.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_users_settings.* TO '$mysql_user'@'%';
GRANT TRIGGER ON sims_test_audit_log.* TO '$mysql_user'@'%';
"

run_test() {
  test_database=$1
  test_file=$2
  echo "Running $test_file on MySQL 8.4 ($test_database)"
  docker run --rm \
    --network "$network" \
    -v "$PWD:/workspace" \
    -w /workspace \
    -e "SIMS_TEST_DATABASE_URL=mysql://$mysql_user:$mysql_password@mysql-test:3306/$test_database" \
    --entrypoint /app/node_modules/.bin/tsx \
    "$image" "$test_file"
}

run_test sims_test_bootstrap scripts/test-mysql-bootstrap.mjs
run_test sims_test_authorization scripts/test-erp-authorization.ts
run_test sims_test_safe_errors scripts/test-erp-safe-errors.ts
run_test sims_test_stock scripts/test-erp-stock.ts
run_test sims_test_authentication scripts/test-erp-auth.ts
run_test sims_test_accounting scripts/test-erp-accounting.ts
run_test sims_test_payments scripts/test-erp-payments.ts
run_test sims_test_finalization scripts/test-erp-finalization.ts
run_test sims_test_fiscal_years scripts/test-erp-fiscal-years.ts
run_test sims_test_user_management scripts/test-erp-user-management.ts
run_test sims_test_auth_actions scripts/test-erp-auth-actions.ts
run_test sims_test_returns scripts/test-erp-returns.ts
run_test sims_test_expenses scripts/test-erp-expenses.ts
run_test sims_test_account_transfers scripts/test-erp-account-transfers.ts
run_test sims_test_capital scripts/test-erp-capital.ts
run_test sims_test_daybook_ops scripts/test-erp-daybook-ops.ts
run_test sims_test_variants scripts/test-erp-variants-conversions.ts
run_test sims_test_reports scripts/test-erp-reports.ts
run_test sims_test_pos scripts/test-erp-pos.ts
run_test sims_test_users_settings scripts/test-erp-users-settings.ts
run_test sims_test_audit_log scripts/test-erp-audit-log.ts

echo "All SIMS MySQL 8.4 integration tests passed."
