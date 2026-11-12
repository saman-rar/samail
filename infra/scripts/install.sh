#!/usr/bin/env bash
#
# Samail production installer / updater.
#
# Runs on the Docker host and needs nothing but Docker + Compose:
#
#   infra/scripts/setup.sh        # writes infra/.env.prod (once)
#   infra/scripts/install.sh      # this script
#
# What it does, in order:
#   1. validates .env.prod and the Docker installation
#   2. starts Postgres, Redis and Stalwart (declarative config is seeded first)
#   3. creates the 587 submission listener + delivery webhook in Stalwart
#   4. restarts Stalwart so v1.1.0 loads them
#   5. starts migrate -> api -> web -> caddy and waits for health
#
# Options:
#   --build          build the API/web images before starting
#   --env-file PATH  alternate env file (default infra/.env.prod)
#   --skip-checks    do not verify required variables (not recommended)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ROOT_DIR="$(cd "${INFRA_DIR}/.." && pwd)"
ENV_FILE="${INFRA_DIR}/.env.prod"
BUILD=0
SKIP_CHECKS=0

say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --build) BUILD=1; shift ;;
    --env-file) ENV_FILE="${2:-}"; shift 2 ;;
    --skip-checks) SKIP_CHECKS=1; shift ;;
    --help | -h)
      sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) die "unknown option: $1 (try --help)" ;;
  esac
done

compose() {
  docker compose --env-file "${ENV_FILE}" -f "${INFRA_DIR}/docker-compose.prod.yml" "$@"
}

env_value() {
  local line
  line="$(grep -E "^$1=" "${ENV_FILE}" | head -n 1 || true)"
  [[ -n "${line}" ]] || return 1
  printf '%s' "${line#*=}"
}

wait_healthy() {
  local service="$1" timeout="${2:-240}" elapsed=0 cid status
  cid="$(compose ps -q "${service}" || true)"
  [[ -n "${cid}" ]] || die "service ${service} is not running — check: compose logs ${service}"

  while (( elapsed < timeout )); do
    status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${cid}" 2>/dev/null || printf 'missing')"
    case "${status}" in
      healthy | running) return 0 ;;
      unhealthy | exited | dead | missing)
        compose logs --tail 60 "${service}" || true
        die "service ${service} is ${status}"
        ;;
    esac
    sleep 2
    elapsed=$((elapsed + 2))
  done

  compose logs --tail 60 "${service}" || true
  die "service ${service} did not become healthy within ${timeout}s"
}

# --- preflight ---------------------------------------------------------------
command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is required"
docker info >/dev/null 2>&1 || die "the Docker daemon is not reachable (is it running?)"

[[ -f "${ENV_FILE}" ]] || die "missing ${ENV_FILE} — run infra/scripts/setup.sh first"

if [[ "${SKIP_CHECKS}" -eq 0 ]]; then
  for key in APP_DOMAIN MAIL_HOSTNAME ACME_EMAIL POSTGRES_PASSWORD STALWART_DB_PASSWORD \
    JWT_SECRET ENCRYPTION_KEY STALWART_WEBHOOK_SECRET STALWART_ADMIN_PASSWORD SETUP_TOKEN; do
    value="$(env_value "${key}" || true)"
    [[ -n "${value}" && "${value}" != "change-me" ]] || die "${ENV_FILE} is missing a real ${key} — re-run setup.sh"
  done

  key_len="$(env_value ENCRYPTION_KEY | wc -c | tr -d ' ')"
  [[ "${key_len}" -eq 64 ]] || die "ENCRYPTION_KEY must be exactly 64 hex characters (found ${key_len})"

  if command -v ss >/dev/null 2>&1; then
    for port in 80 443; do
      if ss -ltnH "sport = :${port}" 2>/dev/null | grep -q .; then
        say "warning: TCP ${port} is already in use — if another web server owns it, stop it or set HTTP_PORT/HTTPS_PORT in ${ENV_FILE}"
      fi
    done
  fi
fi

say "==> Samail production install"
say "    env file: ${ENV_FILE}"

# --- images ------------------------------------------------------------------
if [[ "${BUILD}" -eq 1 ]]; then
  say "==> Building API and web images"
  compose build api web
fi

# --- data services -----------------------------------------------------------
say "==> Starting Postgres, Redis and Stalwart"
compose up -d postgres redis
wait_healthy postgres 120
wait_healthy redis 60
compose up -d stalwart
wait_healthy stalwart 240

# --- Stalwart objects (listener + delivery webhook) --------------------------
say "==> Ensuring the submission listener and delivery webhook"
compose run --rm stalwart-init

say "==> Restarting Stalwart so the listener and webhook are loaded"
compose restart stalwart >/dev/null
wait_healthy stalwart 240

# --- application -------------------------------------------------------------
say "==> Applying database migrations and starting the application"
compose up -d
wait_healthy api 180
wait_healthy web 120

# --- summary -----------------------------------------------------------------
app_domain="$(env_value APP_DOMAIN)"
mail_hostname="$(env_value MAIL_HOSTNAME)"

say ""
say "Samail is up."
say "  dashboard : https://${app_domain}"
say "  setup     : https://${app_domain}/setup   (paste the SETUP_TOKEN from ${ENV_FILE})"
say "  mail host : ${mail_hostname}"
say ""
say "Check status any time:  infra/scripts/samail status"
say "DNS, PTR and port-25 requirements are not something containers can verify —"
say "see docs/dns-and-deliverability.md before expecting Internet delivery."
