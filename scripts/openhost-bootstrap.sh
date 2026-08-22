#!/usr/bin/env bash
# Bootstrap the OpenHost platform (Coolify fork in ./openhost) alongside the
# AI-Website app stack, so the backend can deploy user sites through the
# OpenHost API (DEPLOY_PROVIDER=openhost).
#
# IDEMPOTENT: every step is safe to re-run; existing state is kept.
#
# What this does:
#   a) create /data/openhost/* data dirs, owned by UID 9999 (needs sudo)
#   b) generate /data/openhost/source/.env from openhost/.env.production
#      (random APP_KEY / DB / REDIS / PUSHER secrets; proxy ports pinned from
#      the repo .env — defaults 8180/8543/9190 because the host nginx owns
#      80/443; APP_PORT from OPENHOST_APP_PORT, default 8100)
#   c) create the shared external docker network `openhost`
#   d) generate the SSH keypair OpenHost uses to deploy to localhost
#      (host.docker.internal -> host sshd, root key auth)
#   e) build the OpenHost images and start its stack
#   f) wait for http://localhost:$APP_PORT/api/health
#   g) create a root-team API token (direct PersonalAccessToken insert via
#      artisan tinker), call /api/v1/enable, and upsert OPENHOST_API_TOKEN /
#      OPENHOST_API_URL into the repo .env (update-in-place, never duplicate)
#   h) print a summary
#
# Invoked automatically by scripts/deploy.sh / scripts/upgrade.sh when
# DEPLOY_PROVIDER=openhost (or OPENHOST_ENABLED=true) in the repo .env.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
# shellcheck disable=SC1091
source "$ROOT/scripts/lib.sh"

OPENHOST_DIR="$ROOT/openhost"
# Data dir: shell env wins, then the repo .env, then the Linux default.
# macOS cannot create /data (read-only system volume), so set
# OPENHOST_DATA_DIR in the repo .env there (e.g. /Users/<you>/openhost-data).
DATA_DIR="${OPENHOST_DATA_DIR:-$(env_from_file OPENHOST_DATA_DIR || true)}"
DATA_DIR="${DATA_DIR:-/data/openhost}"
ENV_FILE="$DATA_DIR/source/.env"

# Portable in-place sed: GNU (-i) vs BSD/macOS (-i '').
if sed --version >/dev/null 2>&1; then SED_I=(-i); else SED_I=(-i ''); fi
# Host ports: shell env wins, then the repo .env, then defaults chosen to avoid
# the commonly taken 8000/8080/8001 range (host nginx owns 80/443).
APP_PORT="${OPENHOST_APP_PORT:-$(env_from_file OPENHOST_APP_PORT || true)}"          # OpenHost dashboard/API
APP_PORT="${APP_PORT:-8100}"
PROXY_HTTP_PORT="${OPENHOST_PROXY_HTTP_PORT:-$(env_from_file OPENHOST_PROXY_HTTP_PORT || true)}"
PROXY_HTTP_PORT="${PROXY_HTTP_PORT:-8180}"                                            # Traefik HTTP (host nginx owns 80)
PROXY_HTTPS_PORT="${OPENHOST_PROXY_HTTPS_PORT:-$(env_from_file OPENHOST_PROXY_HTTPS_PORT || true)}"
PROXY_HTTPS_PORT="${PROXY_HTTPS_PORT:-8543}"                                          # Traefik HTTPS (host nginx owns 443)
PROXY_DASHBOARD_PORT="${OPENHOST_PROXY_DASHBOARD_PORT:-$(env_from_file OPENHOST_PROXY_DASHBOARD_PORT || true)}"
PROXY_DASHBOARD_PORT="${PROXY_DASHBOARD_PORT:-9190}"                                  # Traefik dashboard (loopback only)
TOKEN_NAME="ai-website-deploy"

# ── preflight ────────────────────────────────────────────────────────────────
command -v docker >/dev/null 2>&1 || die "docker is not installed."
docker compose version >/dev/null 2>&1 || die "the 'docker compose' plugin is not installed."
command -v openssl >/dev/null 2>&1 || die "openssl is not installed."
command -v curl >/dev/null 2>&1 || die "curl is not installed."
[[ -d "$OPENHOST_DIR" ]] || die "openhost/ checkout not found at $OPENHOST_DIR."
[[ -f "$OPENHOST_DIR/docker-compose.prod.yml" ]] || die "$OPENHOST_DIR/docker-compose.prod.yml missing."

if ! as_root true; then
  cat >&2 <<MSG

✗ Need root (or passwordless sudo) to prepare $DATA_DIR (chown 9999) and the
  host root SSH authorized_keys. Either re-run as root:
    sudo bash scripts/openhost-bootstrap.sh
  or perform the privileged steps manually:
    sudo mkdir -p $DATA_DIR/{source,ssh/keys,ssh/mux,applications,databases,backups,services,proxy/dynamic,sentinel,logs}
    sudo chown -R 9999:0 $DATA_DIR && sudo chmod -R 700 $DATA_DIR
MSG
  exit 1
fi

# ── a) data directories (UID 9999 = the in-container www-data user) ─────────
log "Preparing $DATA_DIR (owned by UID 9999)..."
as_root mkdir -p "$DATA_DIR"/{source,ssh/keys,ssh/mux,applications,databases,backups,services,proxy/dynamic,sentinel,logs}
as_root chown -R 9999:0 "$DATA_DIR"
as_root chmod -R 700 "$DATA_DIR"
ok "Data directories ready."

# ── b) OpenHost .env ─────────────────────────────────────────────────────────
# Set KEY=VALUE in $ENV_FILE: replace an existing line, append when missing.
# The file is owned by UID 9999 mode 600 — all access goes through as_root so
# this works for root and passwordless-sudo operators alike.
env_set() {
  local key="$1" value="$2"
  if as_root grep -q "^${key}=" "$ENV_FILE"; then
    as_root sed "${SED_I[@]}" "s|^${key}=.*|${key}=${value}|" "$ENV_FILE"
  else
    printf '%s=%s\n' "$key" "$value" | as_root tee -a "$ENV_FILE" >/dev/null
  fi
}

# Fill KEY only when the line is missing or has an empty value (mirrors
# openhost/scripts/install.sh update_env_var — never rotates existing secrets).
env_fill_if_empty() {
  local key="$1" value="$2"
  if as_root grep -q "^${key}=$" "$ENV_FILE"; then
    as_root sed "${SED_I[@]}" "s|^${key}=$|${key}=${value}|" "$ENV_FILE"
  elif ! as_root grep -q "^${key}=" "$ENV_FILE"; then
    printf '%s=%s\n' "$key" "$value" | as_root tee -a "$ENV_FILE" >/dev/null
  fi
}

if [[ ! -f "$ENV_FILE" ]]; then
  log "Generating $ENV_FILE..."
  if [[ -f "$OPENHOST_DIR/.env.production" ]]; then
    as_root cp "$OPENHOST_DIR/.env.production" "$ENV_FILE"
  else
    # Defensive fallback (template unreadable/missing): minimal env covering
    # what docker-compose.prod.yml + the app require. Mirrors the keys
    # openhost/scripts/install.sh generates.
    as_root tee "$ENV_FILE" >/dev/null <<EOF
APP_NAME=OpenHost
APP_ENV=production
APP_DEBUG=false
APP_URL=http://localhost:${APP_PORT}
DB_CONNECTION=pgsql
DB_HOST=postgres
DB_PORT=5432
DB_DATABASE=openhost
DB_USERNAME=openhost
REDIS_HOST=redis
REDIS_PORT=6379
PUSHER_HOST=soketi
PUSHER_PORT=6001
PUSHER_SCHEME=http
EOF
  fi
  as_root chown 9999:0 "$ENV_FILE"
  as_root chmod 600 "$ENV_FILE"
  ok "Created $ENV_FILE."
else
  ok "$ENV_FILE already exists — keeping it."
fi

# Random secrets — filled only when empty/missing (idempotent, mirrors
# install.sh step 7). APP_KEY keeps Laravel's base64: prefix convention.
env_fill_if_empty "APP_ID" "$(openssl rand -hex 16)"
env_fill_if_empty "APP_KEY" "base64:$(openssl rand -base64 32)"
env_fill_if_empty "DB_PASSWORD" "$(openssl rand -base64 32)"
env_fill_if_empty "REDIS_PASSWORD" "$(openssl rand -base64 32)"
env_fill_if_empty "PUSHER_APP_ID" "$(openssl rand -hex 32)"
env_fill_if_empty "PUSHER_APP_KEY" "$(openssl rand -hex 32)"
env_fill_if_empty "PUSHER_APP_SECRET" "$(openssl rand -hex 32)"

# Dashboard root user. Without these the RootUserSeeder creates nobody and the
# dashboard stays login-less. Generate a compliant password (mixed case +
# numbers + symbol) when unset and print it ONCE in the summary.
GENERATED_ROOT_PW=""
env_fill_if_empty "ROOT_USERNAME" "admin"
env_fill_if_empty "ROOT_USER_EMAIL" "admin@$(env_from_file DEPLOY_BASE_DOMAIN || echo localhost)"
if ! as_root grep -qE "^ROOT_USER_PASSWORD=.+" "$ENV_FILE"; then
  GENERATED_ROOT_PW="$(openssl rand -base64 18 | tr -dc 'A-Za-z0-9' | head -c 12)aB1!"
  env_set "ROOT_USER_PASSWORD" "$GENERATED_ROOT_PW"
fi

# Port pinning — always enforced: the host nginx owns 80/443, so the OpenHost
# proxy must live on $PROXY_HTTP_PORT/$PROXY_HTTPS_PORT (dashboard $PROXY_DASHBOARD_PORT); the app UI/API on $APP_PORT.
env_set "APP_PORT" "$APP_PORT"
env_set "PROXY_HTTP_PORT" "$PROXY_HTTP_PORT"
env_set "PROXY_HTTPS_PORT" "$PROXY_HTTPS_PORT"
env_set "PROXY_DASHBOARD_PORT" "$PROXY_DASHBOARD_PORT"
# Record the data dir so docker-compose.prod.yml's ${OPENHOST_DATA_DIR} volume
# sources resolve on any host (and future manual compose runs stay consistent).
env_set "OPENHOST_DATA_DIR" "$DATA_DIR"
export OPENHOST_DATA_DIR="$DATA_DIR"
ok "OpenHost .env ready (proxy ${PROXY_HTTP_PORT}/${PROXY_HTTPS_PORT}/${PROXY_DASHBOARD_PORT}, app port ${APP_PORT}, data ${DATA_DIR})."

# ── c) shared docker network ─────────────────────────────────────────────────
if docker network inspect openhost >/dev/null 2>&1; then
  ok "Docker network 'openhost' already exists."
else
  log "Creating external docker network 'openhost'..."
  # IPv6 first (mirrors openhost/scripts/upgrade.sh), plain bridge as fallback.
  docker network create --attachable --ipv6 openhost 2>/dev/null \
    || docker network create --attachable openhost
  ok "Docker network 'openhost' created."
fi

# ── d) SSH keypair for localhost deployments ─────────────────────────────────
# OpenHost deploys to "localhost" by SSHing from inside the container to
# host.docker.internal (mapped to the host gateway) as root, using this key.
# Mirrors openhost/scripts/install.sh lines ~889-898, made re-runnable.
SSH_KEY="$DATA_DIR/ssh/keys/id.root@host.docker.internal"
if [[ -f "$SSH_KEY" ]]; then
  ok "SSH key for host.docker.internal already exists."
else
  log "Generating SSH keypair for localhost deployments..."
  as_root ssh-keygen -t ed25519 -a 100 -f "$SSH_KEY" -q -N "" -C openhost
  as_root chown 9999 "$SSH_KEY"
  # Install the pubkey into the HOST root's authorized_keys (dedupe by the
  # 'openhost' comment, then drop the .pub like install.sh does). Linux only —
  # macOS has no /root and a read-only system volume, so skip with guidance.
  if as_root mkdir -p /root/.ssh 2>/dev/null; then
    as_root chmod 700 /root/.ssh
    as_root touch /root/.ssh/authorized_keys
    as_root chmod 600 /root/.ssh/authorized_keys
    as_root sed "${SED_I[@]}" "/openhost/d" /root/.ssh/authorized_keys
    as_root bash -c "cat '$SSH_KEY.pub' >> /root/.ssh/authorized_keys"
    as_root rm -f "$SSH_KEY.pub"
    ok "SSH key installed into /root/.ssh/authorized_keys (host sshd must allow root pubkey auth)."
  else
    warn "No /root on this host (macOS) — host root SSH install skipped."
    warn "For localhost tenant deployments, add $SSH_KEY.pub to the deploy user's ~/.ssh/authorized_keys and enable Remote Login."
  fi
fi

# ── e) build images + start the OpenHost stack ───────────────────────────────
# quay.io is unreachable from some networks — pre-pull the soketi base image
# through mirror fallbacks and retag it locally so the realtime Dockerfile's
# FROM resolves from the local cache. Override with SOKETI_IMAGE / SOKETI_MIRRORS.
prefetch_soketi_base() {
  local img="${SOKETI_IMAGE:-quay.io/soketi/soketi:1.6-16-alpine}"
  if docker image inspect "$img" >/dev/null 2>&1; then
    ok "soketi base image already present ($img)."
    return 0
  fi
  local mirrors=("$img")
  if [[ -n "${SOKETI_MIRRORS:-}" ]]; then
    # shellcheck disable=SC2206
    mirrors+=($SOKETI_MIRRORS)
  else
    mirrors+=(
      "quay.m.daocloud.io/soketi/soketi:1.6-16-alpine"
      "quay.nju.edu.cn/soketi/soketi:1.6-16-alpine"
    )
  fi
  local candidate
  for candidate in "${mirrors[@]}"; do
    log "Pulling soketi base from $candidate ..."
    # Cap each attempt: a stalled registry can otherwise hang for hours.
    # timeout(1) is GNU coreutils — absent on macOS (unless gtimeout is installed).
    local pull_rc=0
    if command -v timeout >/dev/null 2>&1; then
      timeout "${SOKETI_PULL_TIMEOUT:-300}" docker pull "$candidate" || pull_rc=$?
    elif command -v gtimeout >/dev/null 2>&1; then
      gtimeout "${SOKETI_PULL_TIMEOUT:-300}" docker pull "$candidate" || pull_rc=$?
    else
      docker pull "$candidate" || pull_rc=$?
    fi
    if [[ $pull_rc -eq 0 ]]; then
      [[ "$candidate" != "$img" ]] && docker tag "$candidate" "$img"
      ok "soketi base image ready ($img)."
      return 0
    fi
    warn "Pull failed or timed out from $candidate — trying next mirror."
  done
  die "Could not pull the soketi base image from any registry/mirror. Set SOKETI_IMAGE to a reachable copy and re-run."
}

prefetch_soketi_base

log "Building OpenHost images (this can take a while)..."
bash "$OPENHOST_DIR/scripts/build.sh" latest

log "Starting the OpenHost stack..."
(
  cd "$OPENHOST_DIR"
  LATEST_IMAGE=latest docker compose --env-file "$ENV_FILE" \
    -f docker-compose.yml -f docker-compose.prod.yml \
    up -d --remove-orphans
)
ok "OpenHost stack started."

# ── f) wait for the API ──────────────────────────────────────────────────────
log "Waiting for http://localhost:${APP_PORT}/api/health ..."
healthy=0
for _ in $(seq 1 60); do
  if curl -sf --max-time 5 "http://localhost:${APP_PORT}/api/health" >/dev/null 2>&1; then
    healthy=1
    break
  fi
  sleep 5
done
if [[ "$healthy" -ne 1 ]]; then
  ( cd "$OPENHOST_DIR" && docker compose --env-file "$ENV_FILE" \
      -f docker-compose.yml -f docker-compose.prod.yml logs --tail=60 openhost ) >&2 || true
  die "OpenHost did not become healthy in time (see logs above)."
fi
ok "OpenHost API is healthy."

# ── g) root-team API token + repo .env ───────────────────────────────────────
# Update KEY=VALUE in the repo .env: replace in place when present, append
# when missing. Never duplicates.
upsert_root_env() {
  local key="$1" value="$2"
  touch "$ROOT/.env"
  if grep -q "^${key}=" "$ROOT/.env"; then
    sed "${SED_I[@]}" "s|^${key}=.*|${key}=${value}|" "$ROOT/.env"
  else
    printf '%s=%s\n' "$key" "$value" >>"$ROOT/.env"
  fi
}

# The RootUserSeeder can fail on hosts without outbound internet (its password
# validator calls haveibeenpwned.com). Without user id 0 every API token auth
# fails with 401, so guarantee the root user before creating tokens.
ensure_root_user() {
  docker exec openhost php artisan tinker --execute="
if (!App\Models\User::where('id', 0)->exists()) {
  \$u = (new App\Models\User)->forceFill([
    'id' => 0,
    'name' => env('ROOT_USERNAME', 'admin'),
    'email' => env('ROOT_USER_EMAIL'),
    'password' => Illuminate\Support\Facades\Hash::make(env('ROOT_USER_PASSWORD')),
  ]);
  \$u->save();
  echo 'root-user-created';
} else {
  echo 'root-user-exists';
}
" >/dev/null || die "Failed to ensure the OpenHost root user (is the 'openhost' container up?)."
}
ensure_root_user

create_api_token() {
  local plain
  plain="$(openssl rand -hex 32)"
  # Direct PersonalAccessToken insert: root user id 0, root team id 0,
  # abilities ['root'], token column = sha256 of the plaintext. NOTE: the
  # model's $fillable excludes tokenable_*, so create()/updateOrCreate() drop
  # those columns — assign properties directly (verified against a live stack).
  docker exec openhost php artisan tinker --execute="
\$t = App\Models\PersonalAccessToken::firstOrNew(['name' => '${TOKEN_NAME}']);
\$t->tokenable_type = 'App\Models\User';
\$t->tokenable_id = 0;
\$t->team_id = 0;
\$t->token = hash('sha256', '${plain}');
\$t->abilities = ['root'];
\$t->save();
" >/dev/null || die "Failed to insert the OpenHost API token (is the 'openhost' container up?)."
  # Activate the API for the root team (required once after install).
  curl -sf --max-time 10 -H "Authorization: Bearer ${plain}" \
    "http://localhost:${APP_PORT}/api/v1/enable" >/dev/null \
    || die "Token inserted but /api/v1/enable rejected it."
  printf '%s' "$plain"
}

existing_token="$(env_from_file OPENHOST_API_TOKEN || true)"
if [[ -n "$existing_token" ]] \
   && curl -sf --max-time 10 -H "Authorization: Bearer $existing_token" \
      "http://localhost:${APP_PORT}/api/v1/teams" >/dev/null 2>&1; then
  ok "Existing OPENHOST_API_TOKEN in .env is valid — keeping it."
else
  log "Creating OpenHost root API token '${TOKEN_NAME}'..."
  new_token="$(create_api_token)"
  upsert_root_env "OPENHOST_API_TOKEN" "$new_token"
  ok "API token created and written to .env."
fi
upsert_root_env "OPENHOST_API_URL" "http://openhost:8080"
ok ".env has OPENHOST_API_URL=http://openhost:8080 (reachable from backend/worker containers)."

# ── h) summary ───────────────────────────────────────────────────────────────
cat <<EOF

────────────────────────────────────────────────────────────────
OpenHost bootstrap complete.
  Dashboard / API : http://localhost:${APP_PORT}  (in-container: http://openhost:8080)
  Proxy (Traefik) : HTTP ${PROXY_HTTP_PORT}, HTTPS ${PROXY_HTTPS_PORT}, dashboard ${PROXY_DASHBOARD_PORT}
  Data            : ${DATA_DIR}
  Docker network  : openhost (external, shared with the app stack)
  Repo .env       : OPENHOST_API_URL + OPENHOST_API_TOKEN set
Next: host nginx routing for tenant sites is installed by deploy.sh from
nginx/ai-website.sites.conf (wildcard over DEPLOY_BASE_DOMAIN).
────────────────────────────────────────────────────────────────
EOF

if [[ -n "$GENERATED_ROOT_PW" ]]; then
  cat <<EOF
*** OpenHost dashboard login (shown once — save it now) ***
    email    : $(as_root grep -E '^ROOT_USER_EMAIL=' "$ENV_FILE" | cut -d= -f2-)
    password : ${GENERATED_ROOT_PW}
    (rotate later in the dashboard; stored in $ENV_FILE)
EOF
fi
