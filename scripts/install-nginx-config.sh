#!/usr/bin/env bash
# Install/update the EC2 relay nginx configuration for AI-Website.
#
# The EC2 is a dumb public relay: TLS terminates here, traffic is proxied
# over Tailscale to the Mac Mini running the docker compose stack. Designed
# for the "git push -> git pull on EC2 -> run this script" workflow:
#
#   sudo bash scripts/install-nginx-config.sh [--with-sites] [MAC_TS_IP]
#
# Everything has a default, so zero arguments just works:
#   MAC_TS_IP        $MAC_TS_IP from .env, else the baked-in default below
#   LETSENCRYPT_EMAIL  $LETSENCRYPT_EMAIL from .env, else the baked-in default
#   DOMAIN           ai-web-builder.com (admin subdomain derived)
#   --with-sites     also install the wildcard tenant-sites vhost
#                    (nginx/ai-website.relay-sites.conf, for OpenHost).
#
# Additive on shared hosts: only ever touches
# /etc/nginx/sites-{available,enabled}/$DOMAIN*.conf — other sites on the
# same nginx (e.g. legal-ai) are never modified, and certbot runs in WEBROOT
# mode so nginx is never stopped.
set -euo pipefail

cd "$(dirname "$0")/.."

# ---------------------------------------------------------------------------
# Configuration (env file wins, then these defaults)
# ---------------------------------------------------------------------------
DEFAULT_MAC_TS_IP="100.85.212.11"            # Mac Mini on the tailnet
DEFAULT_EMAIL="admin@ai-web-builder.com"

env_from_file() {
  local key="$1"
  [ -f .env ] || return 1
  local line
  line="$(grep -E "^${key}=" .env | tail -1)" || return 1
  local value="${line#*=}"
  # strip surrounding quotes and CR
  value="${value%\"}"; value="${value#\"}"; value="${value%$'\r'}"
  [ -n "$value" ] && printf '%s' "$value"
}

WITH_SITES=""
MAC_TS_IP_ARG=""
for arg in "$@"; do
  case "$arg" in
    --with-sites) WITH_SITES="--with-sites" ;;
    *) MAC_TS_IP_ARG="$arg" ;;
  esac
done

MAC_TS_IP="${MAC_TS_IP_ARG:-$(env_from_file MAC_TS_IP || echo "$DEFAULT_MAC_TS_IP")}"
DOMAIN="${DOMAIN:-ai-web-builder.com}"
ADMIN_DOMAIN="${ADMIN_DOMAIN:-admin.$DOMAIN}"
CERT_PATH="${CERT_PATH:-/etc/letsencrypt/live/$DOMAIN/fullchain.pem}"
KEY_PATH="${KEY_PATH:-/etc/letsencrypt/live/$DOMAIN/privkey.pem}"
CERTBOT_EMAIL="${CERTBOT_EMAIL:-$(env_from_file LETSENCRYPT_EMAIL || echo "$DEFAULT_EMAIL")}"

SRC="nginx/ai-website.relay.conf"
SRC_SITES="nginx/ai-website.relay-sites.conf"
DEST_DIR="/etc/nginx/sites-available"
ENABLED_DIR="/etc/nginx/sites-enabled"
DEST="$DEST_DIR/$DOMAIN.conf"
LINK="$ENABLED_DIR/$DOMAIN.conf"
WEBROOT="/var/www/certbot"

if [ ! -f "$SRC" ]; then
  echo "ERROR: relay template not found: $SRC (run from a repo checkout)" >&2
  exit 1
fi
if ! [[ "$MAC_TS_IP" =~ ^100\. ]]; then
  echo "WARNING: '$MAC_TS_IP' does not look like a Tailscale IP (100.64.0.0/10)." >&2
fi

if [ "$EUID" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
else
  SUDO=""
fi

if ! command -v nginx >/dev/null 2>&1; then
  echo "ERROR: nginx is not installed on this host" >&2
  exit 1
fi

$SUDO mkdir -p "$DEST_DIR" "$ENABLED_DIR" "$WEBROOT"

# Reachability sanity check: the Mac must answer on the tailnet before we
# point production traffic at it.
if ! ping -c1 -W3 "$MAC_TS_IP" >/dev/null 2>&1; then
  echo "WARNING: $MAC_TS_IP does not answer ping — is Tailscale up on both nodes?" >&2
fi

install_http_placeholder() {
  $SUDO tee "$DEST" >/dev/null <<EOF
server {
    listen 80;
    server_name $DOMAIN www.$DOMAIN $ADMIN_DOMAIN;

    root $WEBROOT;

    location /.well-known/acme-challenge/ {
        try_files \$uri =404;
    }

    location / {
        add_header Content-Type text/plain;
        return 200 "AI-Website placeholder - certificate pending for $DOMAIN\n";
    }
}
EOF
  $SUDO ln -sf "$DEST" "$LINK"
  $SUDO nginx -t && $SUDO systemctl reload-or-restart nginx
}

install_final_config() {
  sed -e "s|__MAC_TS_IP__|$MAC_TS_IP|g" \
      -e "s|__CERT_PATH__|$CERT_PATH|g" \
      -e "s|__KEY_PATH__|$KEY_PATH|g" \
      "$SRC" | $SUDO tee "$DEST" >/dev/null
  $SUDO ln -sf "$DEST" "$LINK"

  if [ "$WITH_SITES" = "--with-sites" ]; then
    sed -e "s|__MAC_TS_IP__|$MAC_TS_IP|g" \
        "$SRC_SITES" | $SUDO tee "$DEST_DIR/$DOMAIN.sites.conf" >/dev/null
    $SUDO ln -sf "$DEST_DIR/$DOMAIN.sites.conf" "$ENABLED_DIR/$DOMAIN.sites.conf"
  fi

  if $SUDO nginx -t; then
    $SUDO systemctl reload-or-restart nginx
    echo "Relay config installed for $DOMAIN (+ $ADMIN_DOMAIN) -> $MAC_TS_IP"
  else
    echo "ERROR: nginx config test failed" >&2
    return 1
  fi
}

# 1. Certificates already present: install the final config directly.
if [ -f "$CERT_PATH" ] && [ -f "$KEY_PATH" ]; then
  install_final_config
  exit 0
fi

# 2. No certificate yet: placeholder vhost on :80 (with the ACME webroot),
#    then certbot in WEBROOT mode — nginx keeps running, so other sites on
#    this host are never interrupted.
echo "TLS certificates not found at $CERT_PATH / $KEY_PATH"

if ! command -v certbot >/dev/null 2>&1; then
  echo "ERROR: certbot is not installed (apt install certbot), or provide CERT_PATH/KEY_PATH." >&2
  exit 1
fi

echo "Installing temporary HTTP placeholder (keeps nginx valid for ACME)..."
install_http_placeholder

echo "Obtaining certificates for $DOMAIN, www.$DOMAIN, $ADMIN_DOMAIN (email: $CERTBOT_EMAIL) ..."
CERTBOT_ARGS=(
  certbot certonly --webroot -w "$WEBROOT"
  --non-interactive --agree-tos
  -d "$DOMAIN" -d "www.$DOMAIN" -d "$ADMIN_DOMAIN"
)
if [ -n "$CERTBOT_EMAIL" ]; then
  CERTBOT_ARGS+=(--email "$CERTBOT_EMAIL")
else
  CERTBOT_ARGS+=(--register-unsafely-without-email)
fi

if ! $SUDO "${CERTBOT_ARGS[@]}"; then
  echo "ERROR: certbot failed. The HTTP placeholder remains installed." >&2
  echo "Common causes: DNS A records not pointing at this EC2's Elastic IP, or port 80 blocked by the security group." >&2
  exit 1
fi

echo "Certificates obtained. Installing final relay config."
install_final_config
