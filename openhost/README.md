<div align="center">

# OpenHost
An open-source & self-hostable platform for deploying applications and managing servers.

</div>

## About the Project

OpenHost is a self-hosted platform that helps you manage your servers, deploy applications, and run databases on your own hardware. You only need an SSH connection to get started.

It is designed to run entirely on your own infrastructure with **no external dependencies** — no prebuilt images fetched from remote registries, no CDN downloads, and no telemetry.

## Features

- **Self-contained deployment** — builds all Docker images locally from source
- **Application deployment** — deploy apps from Git repositories or Docker images
- **Database management** — one-click databases (PostgreSQL, MySQL, Redis, MongoDB, etc.)
- **Service templates** — deploy popular open-source services with preconfigured settings
- **Reverse proxy** — automatic Traefik/Caddy proxy with SSL certificate management
- **Multi-server support** — manage multiple servers from a single dashboard
- **Real-time terminal** — built-in web terminal for server access
- **Automated backups** — schedule backups for databases and applications

## Architecture

OpenHost runs as a set of Docker containers on your server:

| Container | Purpose |
|-----------|---------|
| `openhost` | Main application (PHP/Laravel) |
| `openhost-db` | PostgreSQL database |
| `openhost-redis` | Redis cache/queue |
| `openhost-realtime` | Soketi WebSocket server |
| `openhost-proxy` | Traefik reverse proxy (dynamically managed) |

## Requirements

- Linux server (Ubuntu, Debian, CentOS, Rocky Linux, etc.)
- Docker 24.0+ and Docker Compose
- At least 2 CPU cores and 2GB RAM
- Ports: `8000` (dashboard), `8080` (proxy), `8443` (proxy HTTPS) — configurable

## Quick Start

### 1. Clone the Repository

```bash
git clone https://github.com/YOURORG/openhost.git
cd openhost
```

### 2. Build Docker Images Locally

```bash
bash scripts/build.sh latest
```

This builds three images locally:
- `openhost/app:latest`
- `openhost/realtime:latest`
- `openhost/helper:latest`

### 3. Install OpenHost

For the first install, pass the root user credentials and other settings as environment variables:

```bash
sudo env ROOT_USERNAME=admin ROOT_USER_EMAIL=admin@example.com ROOT_USER_PASSWORD=SecurePassword123 AUTOUPDATE=false DOCKER_ADDRESS_POOL_BASE=172.16.0.0/12 bash scripts/install.sh
```

These environment variables are required on first run. The install script does not read `ROOT_USERNAME`, `ROOT_USER_PASSWORD`, `ROOT_USER_EMAIL`, or `AUTOUPDATE` from `.env.production`.

This will:
- Install Docker if not present
- Copy configuration files to `/data/openhost`
- Generate environment variables
- Create SSH keys for localhost access
- Start all containers

After installation, OpenHost will be available at `http://YOUR_SERVER_IP:8000`.

### 4. Configure Nginx (Recommended)

If you already have nginx running on port 80/443, use the provided nginx configuration:

```bash
sudo cp nginx/openhost.conf /etc/nginx/sites-available/openhost
sudo ln -s /etc/nginx/sites-available/openhost /etc/nginx/sites-enabled/openhost
sudo nginx -t
sudo systemctl reload nginx
```

This setup:
- Serves the OpenHost dashboard through your domain
- Proxies all app domains to the OpenHost proxy on port `8080`

**Proxy Port Configuration:**

By default, OpenHost uses custom proxy ports to avoid conflicts with your existing nginx:

```env
PROXY_HTTP_PORT=8080
PROXY_HTTPS_PORT=8443
PROXY_HTTP3_PORT=8443
PROXY_DASHBOARD_PORT=9090
```

Set these in `/data/openhost/source/.env` before starting the proxy.

### 5. Complete Setup

1. Visit your server's IP or domain on port `8000`
2. Create the root user account
3. Go to **Settings** and set your instance FQDN
4. Activate the proxy in **Server → Proxy** (it will use port `8080`)
5. Deploy your first application!

## Configuration

### Environment Variables

Key variables in `/data/openhost/source/.env`:

| Variable | Default | Description |
|----------|---------|-------------|
| `APP_NAME` | `OpenHost` | Application name |
| `APP_PORT` | `8000` | Dashboard port |
| `DB_DATABASE` | `openhost` | Database name |
| `PROXY_HTTP_PORT` | `8080` | Proxy HTTP port |
| `PROXY_HTTPS_PORT` | `8443` | Proxy HTTPS port |
| `BASE_CONFIG_PATH` | `/data/openhost` | Data storage path |
| `AUTOUPDATE` | `false` | Auto-update disabled |

### Using Your Existing Nginx

If nginx is already running on port 80, OpenHost's proxy can run on alternate ports. Configure nginx to proxy app domains:

```nginx
server {
    listen 80;
    server_name app.yourdomain.com;

    location / {
        proxy_pass http://localhost:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

## Upgrading

To upgrade OpenHost from your local source:

```bash
sudo bash scripts/upgrade.sh
```

This rebuilds all images from the current source code and restarts containers. No external downloads.

## Development

For local development:

```bash
cp .env.development.example .env
# Edit .env with your settings
docker compose -f docker-compose.dev.yml up -d
```

## Project Structure

```
├── app/                  # Laravel application code
├── bootstrap/            # Helpers and constants
├── config/               # Configuration files
├── docker/               # Dockerfiles for production, helper, realtime
├── nginx/                # Nginx configuration example
├── resources/views/      # Blade templates
├── scripts/              # Install, upgrade, and build scripts
├── docker-compose.yml    # Base Docker Compose configuration
├── docker-compose.prod.yml  # Production overrides
└── README.md             # This file
```

## License

Apache-2.0
