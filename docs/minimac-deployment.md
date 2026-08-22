# Deployment: Mac Mini + Cloudflare Tunnel (ACTIVE) / EC2 relay (fallback)

**This document describes two public-edge models. The ACTIVE production
deployment is the Cloudflare Tunnel variant below** (live since 2026-08-22):
`cloudflared` runs on the Mac Mini as a LaunchAgent
(`~/Library/LaunchAgents/com.aiwebsite.cloudflared.plist`), with explicit
`--edge` IPs because the local router/ISP strips SRV records, and
`--protocol http2`. Ingress config: `~/.cloudflared/config.yml`
(admin → :3001, `/api/*` + `/health|/live|/ready` → :4000, else → :3000).
Manage with `launchctl kickstart -k gui/<uid>/com.aiwebsite.cloudflared`;
logs at `/tmp/cloudflared-err.log`. The EC2 relay model below remains
documented as the fallback.

> ⚠️ **Hiddify (or any TUN-mode proxy) must stay OFF on the Mac** — its DNS
> hijack kills cloudflared's edge discovery. If a proxy is ever needed, it
> must bypass cloudflared.

Architecture: the full AI-Website stack runs on a Mac Mini (Apple Silicon,
32 GB RAM); Cloudflare's edge terminates TLS near each user and reaches the
Mac through an outbound-only tunnel. DNS (Cloudflare) CNAMEs
`ai-web-builder.com`, `www` and `admin` to the tunnel.

```
public → https://ai-web-builder.com (Cloudflare edge, anycast)
       → cloudflared tunnel (outbound only, no open ports) → Mac Mini
       → docker compose stack (frontend :3000, admin :3001, backend :4000)
```

---

# Fallback model: Mac Mini + EC2 public relay

Architecture: the full AI-Website stack runs on a Mac Mini (Apple Silicon,
32 GB RAM) reachable only through Tailscale; a small EC2 instance is a dumb
public nginx relay. The public domain (Spaceship DNS) points at the EC2's
Elastic IP.

```
public → https://ai-web-builder.com (Spaceship → EC2 Elastic IP) → nginx on EC2
       → Tailscale tunnel → Mac Mini (100.x.y.z:3100/3101/4100) → docker compose stack
```

> The Tailscale IP (`100.64.0.0/10`) is NOT publicly routable — never point
> public DNS at it. The EC2 relay is what makes the platform public.

What runs where (nothing heavy is local by design):

| Layer | Location |
|---|---|
| nginx relay + TLS | EC2 (tiny, e.g. t4g.nano/t3.micro) |
| frontend / backend / worker / admin / redis | Mac Mini (docker compose) |
| Postgres + Auth | Supabase (managed, off-box) |
| Sandboxes (user apps) | E2B (managed, off-box) |
| LLM inference | TokenFree / OpenRouter / … (off-box) |

## Alternative: Cloudflare Tunnel (lower latency, one less server)

Before committing to the relay model, consider `cloudflared` on the Mac Mini
with the domain's DNS delegated to Cloudflare:

- **Latency**: Cloudflare's anycast edge terminates TLS in a PoP near the
  *user*, then rides Cloudflare's backbone to the tunnel — usually faster
  worldwide than "user → single EC2 region → WireGuard → Mac", especially for
  users far from the EC2 region. With the relay, pick the EC2 region closest
  to the Mac and to your users — both legs add up.
- **Robustness**: no EC2 to patch/pay/lose, no Elastic IP, no certbot
  (Cloudflare issues edge certs), built-in DDoS protection. SSE works fine.
- **Cost**: free tier is sufficient.

Trade-offs: you must move DNS to Cloudflare nameservers, and you depend on
Cloudflare for your public edge. The rest of this document describes the EC2
relay (same model as the reference legal-ai deployment); the Cloudflare
variant replaces Phase 2–3 with a `cloudflared` service + a public hostname
pointing at `http://localhost:3000` on the Mac (no Tailscale ports needed).

## Phase 0 — Prerequisites

- The stack builds and runs locally on the Mac (already true; see README).
- Tailscale installed on the Mac (`brew install --cask tailscale`), signed in:
  ```bash
  tailscale ip -4        # -> MAC_TS_IP, e.g. 100.85.212.11
  ```
- In the Tailscale admin console: **Machines → the Mac → ⋯ → Disable key
  expiry** (otherwise the tunnel dies silently after 90 days). Do the same
  for the EC2 node once it joins.
- An EC2 instance (any small size) with an **Elastic IP**, security group
  inbound: 80/tcp, 443/tcp, SSH only.
- `.env` on the Mac has `MAC_TS_IP=<the Mac's tailscale IPv4>` (already set).

## Phase 1 — The stack on the Mac Mini

Ports 3100/3101/4100 on the Tailscale IP are used instead of 3000/3001/4000
to avoid colliding with other stacks on this Mac (e.g. legal-ai owns the
TS IP's port 3000). The loopback bindings stay untouched for local dev.

```bash
cd /path/to/AI-Website
docker compose -f docker-compose.yml -f docker-compose.tailscale.yml up -d
docker compose ps                                  # all healthy

# From the Mac itself, over the tailnet interface:
curl -s -o /dev/null -w "%{http_code}\n" http://$MAC_TS_IP:3100/en   # frontend -> 200
curl -s http://$MAC_TS_IP:4100/health                              # backend  -> OK
curl -s -o /dev/null -w "%{http_code}\n" http://$MAC_TS_IP:3101/login # admin   -> 200
```

Mac Mini hardening for production duty:

- System Settings → Energy → **Prevent sleep** + **Start up automatically
  after power failure**.
- Docker Desktop (or OrbStack): launch at login.
- Leave the machine on a UPS if possible; the relay health-checks the Mac
  and will serve 502s during any downtime.

## Phase 2 — EC2 becomes a pure relay

```bash
# 1. Assign an Elastic IP (AWS console) so the address survives restarts.

# 2. Spaceship DNS for ai-web-builder.com — A records (TTL 300):
#      @     -> <EC2 Elastic IP>
#      www   -> <EC2 Elastic IP>
#      admin -> <EC2 Elastic IP>

# 3. Tailscale on the EC2 (already done if this is the legal-ai relay box):
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
ping 100.85.212.11        # MAC_TS_IP must answer from the EC2

# 4. nginx + certbot (skip whatever is already installed):
sudo apt install -y nginx certbot

# 5. Push the repo, pull it on the EC2, run the installer — zero arguments
#    needed: it reads MAC_TS_IP and LETSENCRYPT_EMAIL from .env (with
#    baked-in defaults for this codebase):
sudo bash scripts/install-nginx-config.sh
```

The script (idempotent, additive):

- reads `MAC_TS_IP` and `LETSENCRYPT_EMAIL` from `.env` (falling back to the
  baked-in defaults `100.85.212.11` / `admin@ai-web-builder.com`), and
  sanity-pings the Mac over the tailnet;
- **shares the EC2 safely with other sites** (e.g. legal-ai): it only ever
  writes `/etc/nginx/sites-{available,enabled}/ai-web-builder.com*.conf`,
  and certbot runs in **webroot mode**, so nginx is never stopped and the
  other sites never see downtime;
- if no certificate exists yet: installs an HTTP placeholder, then obtains
  certs for `ai-web-builder.com`, `www` and `admin.ai-web-builder.com`;
- renders `nginx/ai-website.relay.conf` with the Mac's Tailscale IP into
  `/etc/nginx/sites-available/`, enables it, `nginx -t`, reloads.
- Re-run it any time after `git pull` — it is the same "push → pull → run"
  loop you already use for legal-ai.

What the relay config does (`nginx/ai-website.relay.conf`):

- `ai-web-builder.com` + `www` → frontend `MAC_TS_IP:3100`;
  `/api/*`, `/health`, `/live`, `/ready` → backend `MAC_TS_IP:4100`;
- `admin.ai-web-builder.com` → admin `MAC_TS_IP:3101` (+ `/api/admin/*` → backend);
- SSE endpoints (`/api/agent-stream`, `/api/chat`, …) get
  `proxy_buffering off`, no gzip, 900s timeouts — required for the
  generation stream;
- **upstream keepalive** — reused connections across the tunnel, the biggest
  latency win available in a relay setup;
- rate-limit zones for the API and a stricter one on auth endpoints.

## Phase 3 — Verify

```bash
# From anywhere:
curl -s https://ai-web-builder.com/health              # backend via relay
curl -s -o /dev/null -w "%{http_code}\n" https://ai-web-builder.com/en
curl -s -o /dev/null -w "%{http_code}\n" https://admin.ai-web-builder.com/login
```

Then in a browser: sign up, run a small generation end-to-end (watch the SSE
stream progress live — if it hangs, check the relay's SSE settings), open the
admin dashboard.

## Phase 4 — Harden

- **Tailscale ACLs** (admin console): allow the EC2 node to reach the Mac
  only on ports 3100, 3101, 4100 (and 8180 later if OpenHost tenant sites
  are enabled). A compromised relay then can't reach anything else on the
  tailnet.
- **EC2 security group**: inbound 80/443/SSH only.
- **Backups**: the stateful pieces are off-box (Supabase, E2B), but back up
  the `agent_store_data` volume (project snapshots) and `.env` nightly —
  rsync to the EC2 works (it does almost nothing else).
- **Renewals**: certbot's systemd timer renews automatically; the relay
  config keeps the ACME webroot on port 80 for that.
- **Watch the home/office uplink**: user-facing bandwidth is now your
  connection. API/SSE traffic is light (previews are served from e2b.app,
  not your pipe), but generation streams are long-lived — a flaky uplink
  will show up as dropped SSE first.

## Optional: tenant sites (OpenHost)

When OpenHost is enabled on the Mac (DEPLOY_PROVIDER=openhost), user apps
are served by Traefik on the Mac's port 8180. Install the wildcard vhost:

```bash
sudo bash scripts/install-nginx-config.sh --with-sites
```

This adds `*.ai-web-builder.com` on port 80 (HTTP only — wildcard TLS needs
DNS-01 validation) forwarding to Traefik over the tunnel. Exact
`server_name`s in the main config (root/www/admin) win over the wildcard.

## Latency checklist (already in the configs, for reference)

- HTTP/2 on the relay edge (multiplexed user connections).
- Upstream `keepalive` to the Mac (no per-request tunnel handshake).
- `proxy_buffering off` + `gzip off` only on SSE routes; gzip stays on for
  normal traffic.
- EC2 region: pick the one with the best RTT to the Mac's location AND to
  your user base; measure both legs (`ping $MAC_TS_IP` from the EC2).
- Tailscale uses direct WireGuard P2P when NAT traversal succeeds — check
  `tailscale status` on the EC2: the Mac should show `direct`, not `relay
  "derp"`. If it falls back to DERP, open UDP 3478/41641 outbound on the
  Mac's network or hardcode a port forward for WireGuard.
- If worldwide latency still matters more than a server-less setup, migrate
  to the Cloudflare Tunnel variant at the top of this document.
