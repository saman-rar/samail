#!/usr/bin/env bash
#
# Samail production setup.
#
# Writes infra/.env.prod with strong random secrets and the host names you
# choose, then prints the exact commands to bring the stack up.
#
#   interactive:      infra/scripts/setup.sh
#   non-interactive:  infra/scripts/setup.sh --app-domain mail.example.com \
#                       --mail-hostname mail.example.com --email admin@example.com --yes
#
# Options: --app-domain, --mail-hostname, --email, --output PATH, --force, --yes
#
# Re-running with --force changes host names but NEVER regenerates secrets that
# already exist in the target file: rotating ENCRYPTION_KEY would make every
# stored mailbox password and DKIM key undecryptable, and rotating the database
# passwords would lock the stack out of its own volumes.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
TEMPLATE="${INFRA_DIR}/.env.prod.example"
OUTPUT="${INFRA_DIR}/.env.prod"

APP_DOMAIN=""
MAIL_HOSTNAME=""
ACME_EMAIL=""
ASSUME_YES=0
FORCE=0

say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

usage() {
  sed -n '2,16p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --app-domain) APP_DOMAIN="${2:-}"; shift 2 ;;
    --mail-hostname) MAIL_HOSTNAME="${2:-}"; shift 2 ;;
    --email) ACME_EMAIL="${2:-}"; shift 2 ;;
    --output) OUTPUT="${2:-}"; shift 2 ;;
    --force) FORCE=1; shift ;;
    --yes | -y) ASSUME_YES=1; shift ;;
    --help | -h) usage; exit 0 ;;
    *) die "unknown option: $1 (try --help)" ;;
  esac
done

command -v openssl >/dev/null 2>&1 || die "openssl is required to generate secrets"
[[ -f "${TEMPLATE}" ]] || die "missing template: ${TEMPLATE}"

if [[ -f "${OUTPUT}" && "${FORCE}" -ne 1 ]]; then
  die "${OUTPUT} already exists; re-run with --force to update it (secrets are preserved)"
fi

# Value of KEY in the existing file, if any — used to preserve secrets on rerun.
existing() {
  local key="$1" line=""
  if [[ -f "${OUTPUT}" ]]; then
    line="$(grep -E "^${key}=" "${OUTPUT}" | head -n 1 || true)"
  fi
  [[ -n "${line}" ]] || return 1
  printf '%s' "${line#*=}"
}

prompt() {
  # prompt <label> <default> -> echoes the answer
  local label="$1" default="${2:-}" answer=""
  if [[ "${ASSUME_YES}" -eq 1 ]]; then
    printf '%s' "${default}"
    return
  fi
  if [[ -n "${default}" ]]; then
    read -r -p "${label} [${default}]: " answer || true
    printf '%s' "${answer:-${default}}"
  else
    read -r -p "${label}: " answer || true
    printf '%s' "${answer}"
  fi
}

if [[ -z "${APP_DOMAIN}" ]]; then
  APP_DOMAIN="$(prompt 'Dashboard domain (e.g. mail.example.com)' "$(existing APP_DOMAIN || printf 'mail.example.com')")"
fi
if [[ -z "${MAIL_HOSTNAME}" ]]; then
  MAIL_HOSTNAME="$(prompt 'Mail hostname / MX (e.g. mail.example.com)' "${APP_DOMAIN}")"
fi
if [[ -z "${ACME_EMAIL}" ]]; then
  ACME_EMAIL="$(prompt 'Email for Let'\''s Encrypt notices' "postmaster@${APP_DOMAIN#mail.}")"
fi

valid_host() { [[ "$1" =~ ^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$ ]]; }
valid_email() { [[ "$1" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]]; }

valid_host "${APP_DOMAIN}" || die "not a hostname: ${APP_DOMAIN}"
valid_host "${MAIL_HOSTNAME}" || die "not a hostname: ${MAIL_HOSTNAME}"
valid_email "${ACME_EMAIL}" || die "not an email address: ${ACME_EMAIL}"
[[ "${#APP_DOMAIN}" -le 120 && "${#MAIL_HOSTNAME}" -le 120 ]] || die "hostname is too long"

hex() { openssl rand -hex "$1"; }
b64() { openssl rand -base64 "$1" | tr -d '\n=+/' | cut -c1-"$2"; }

# Generated once. Preserved verbatim when the file already exists.
JWT_SECRET="$(existing JWT_SECRET || b64 48 64)"
ENCRYPTION_KEY="$(existing ENCRYPTION_KEY || hex 32)"
STALWART_WEBHOOK_SECRET="$(existing STALWART_WEBHOOK_SECRET || hex 32)"
POSTGRES_PASSWORD="$(existing POSTGRES_PASSWORD || hex 24)"
STALWART_DB_PASSWORD="$(existing STALWART_DB_PASSWORD || hex 24)"
STALWART_ADMIN_PASSWORD="$(existing STALWART_ADMIN_PASSWORD || b64 24 32)"
# One-time token for the public first-run wizard (gate I).
SETUP_TOKEN="$(existing SETUP_TOKEN || hex 16)"

# A leading '-' would make the value look like a CLI flag to compose; the b64
# alphabet is filtered above for that reason.
[[ "${#JWT_SECRET}" -ge 32 ]] || die "could not generate JWT_SECRET"
[[ "${#ENCRYPTION_KEY}" -eq 64 ]] || die "could not generate ENCRYPTION_KEY"
[[ "${#SETUP_TOKEN}" -ge 32 ]] || die "could not generate SETUP_TOKEN"

umask 077
tmp="$(mktemp "${OUTPUT}.XXXXXX")"
trap 'rm -f "${tmp}"' EXIT

sed \
  -e "s|^APP_DOMAIN=.*|APP_DOMAIN=${APP_DOMAIN}|" \
  -e "s|^MAIL_HOSTNAME=.*|MAIL_HOSTNAME=${MAIL_HOSTNAME}|" \
  -e "s|^APP_BASE_URL=.*|APP_BASE_URL=https://${APP_DOMAIN}|" \
  -e "s|^WEB_BASE_URL=.*|WEB_BASE_URL=https://${APP_DOMAIN}|" \
  -e "s|^CORS_ORIGINS=.*|CORS_ORIGINS=https://${APP_DOMAIN}|" \
  -e "s|^ACME_EMAIL=.*|ACME_EMAIL=${ACME_EMAIL}|" \
  -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${POSTGRES_PASSWORD}|" \
  -e "s|^STALWART_DB_PASSWORD=.*|STALWART_DB_PASSWORD=${STALWART_DB_PASSWORD}|" \
  -e "s|^JWT_SECRET=.*|JWT_SECRET=${JWT_SECRET}|" \
  -e "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=${ENCRYPTION_KEY}|" \
  -e "s|^STALWART_WEBHOOK_SECRET=.*|STALWART_WEBHOOK_SECRET=${STALWART_WEBHOOK_SECRET}|" \
  -e "s|^STALWART_ADMIN_PASSWORD=.*|STALWART_ADMIN_PASSWORD=${STALWART_ADMIN_PASSWORD}|" \
  -e "s|^SETUP_TOKEN=.*|SETUP_TOKEN=${SETUP_TOKEN}|" \
  "${TEMPLATE}" >"${tmp}"

# Fail loudly if a placeholder survived the substitution.
if grep -q 'change-me' "${tmp}"; then
  grep -n 'change-me' "${tmp}" >&2 || true
  die "a placeholder was not replaced; check the template keys"
fi

mv "${tmp}" "${OUTPUT}"
trap - EXIT
chmod 600 "${OUTPUT}"

say ""
say "Wrote ${OUTPUT} (mode 600) for:"
say "  dashboard : https://${APP_DOMAIN}"
say "  mail host : ${MAIL_HOSTNAME}"
say ""
say "Next:"
say "  1. Point DNS at this host: A/MX for ${MAIL_HOSTNAME}, A for ${APP_DOMAIN},"
say "     plus SPF, DKIM (after the first domain is created) and DMARC —"
say "     see docs/dns-and-deliverability.md"
say "  2. Open 25/80/443/465/587/993/4190 in the firewall"
say "  3. infra/scripts/install.sh   (starts the stack, applies migrations, configures Stalwart)"
say "  4. Open https://${APP_DOMAIN}/setup and paste the setup token below"
say ""
say "  Setup token (one-time, required by the wizard):"
say "    ${SETUP_TOKEN}"
say ""
say "All other secrets are stored in ${OUTPUT}; back it up — losing"
say "ENCRYPTION_KEY makes existing mailbox passwords and DKIM keys unrecoverable."
