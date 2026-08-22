#!/bin/bash
## OpenHost Upgrade Script
## Builds and deploys from local source - no external CDN dependencies

LATEST_IMAGE=${1:-latest}
LATEST_HELPER_VERSION=${2:-latest}
REGISTRY_URL=${3:-}
SKIP_BACKUP=${4:-false}
ENV_FILE="/data/openhost/source/.env"
STATUS_FILE="/data/openhost/source/.upgrade-status"

DATE=$(date +%Y-%m-%d-%H-%M-%S)
LOGFILE="/data/openhost/source/upgrade-${DATE}.log"

# Helper function to log with timestamp
log() {
    echo "[$(date "+%Y-%m-%d %H:%M:%S")] $1" >>"$LOGFILE"
}

# Helper function to log section headers
log_section() {
    echo "" >>"$LOGFILE"
    echo "============================================================" >>"$LOGFILE"
    echo "[$(date "+%Y-%m-%d %H:%M:%S")] $1" >>"$LOGFILE"
    echo "============================================================" >>"$LOGFILE"
}

# Helper function to write upgrade status for API polling
write_status() {
    local step="$1"
    local message="$2"
    echo "${step}|${message}|$(date -Iseconds)" > "$STATUS_FILE"
}

echo ""
echo "=========================================="
echo "   OpenHost Upgrade - ${DATE}"
echo "=========================================="
echo ""

# Initialize log file with header
echo "============================================================" >>"$LOGFILE"
echo "OpenHost Upgrade Log" >>"$LOGFILE"
echo "Started: $(date "+%Y-%m-%d %H:%M:%S")" >>"$LOGFILE"
echo "Target Version: ${LATEST_IMAGE}" >>"$LOGFILE"
echo "Helper Version: ${LATEST_HELPER_VERSION}" >>"$LOGFILE"
echo "============================================================" >>"$LOGFILE"

# Determine source directory (where this script is located)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

log_section "Step 1/6: Copying configuration files from source"
write_status "1" "Copying configuration files from source"
echo "1/6 Copying configuration files from source..."
log "Copying local configuration files..."

mkdir -p /data/openhost/source

cp "$SOURCE_DIR/docker-compose.yml" /data/openhost/source/docker-compose.yml
cp "$SOURCE_DIR/docker-compose.prod.yml" /data/openhost/source/docker-compose.prod.yml
cp "$SOURCE_DIR/.env.production" /data/openhost/source/.env.production

log "Configuration files copied successfully"
echo "     Done."

# Extract all images from docker-compose configuration
log "Extracting all images from docker-compose configuration..."
COMPOSE_FILES="-f /data/openhost/source/docker-compose.yml -f /data/openhost/source/docker-compose.prod.yml"

# Check if custom compose file exists
if [ -f /data/openhost/source/docker-compose.custom.yml ]; then
    COMPOSE_FILES="$COMPOSE_FILES -f /data/openhost/source/docker-compose.custom.yml"
    log "Including custom docker-compose.yml in image extraction"
fi

# Get all unique images from docker compose config
# LATEST_IMAGE env var is needed for image substitution in compose files
IMAGES=$(LATEST_IMAGE=${LATEST_IMAGE} docker compose --env-file "$ENV_FILE" $COMPOSE_FILES config --images 2>/dev/null | sort -u)

if [ -z "$IMAGES" ]; then
    log "ERROR: Failed to extract images from docker-compose files"
    write_status "error" "Failed to parse docker-compose configuration"
    echo "     ERROR: Failed to parse docker-compose configuration. Aborting upgrade."
    exit 1
fi

log "Images to build/pull:"
echo "$IMAGES" | while read img; do log "  - $img"; done

# Backup existing .env file before making any changes
if [ "$SKIP_BACKUP" != "true" ]; then
    if [ -f "$ENV_FILE" ]; then
        echo "     Creating backup of .env file..."
        log "Creating backup of .env file to .env-$DATE"
        cp "$ENV_FILE" "$ENV_FILE-$DATE"
        log "Backup created: ${ENV_FILE}-${DATE}"
    else
        log "WARNING: No existing .env file found to backup"
    fi
fi

log_section "Step 2/6: Updating environment configuration"
write_status "2" "Updating environment configuration"
echo ""
echo "2/6 Updating environment configuration..."
log "Merging .env.production values into .env"
awk -F "=" "!seen[\$1]++" "$ENV_FILE" /data/openhost/source/.env.production > "$ENV_FILE.tmp" && mv "$ENV_FILE.tmp" "$ENV_FILE"
log "Environment file merged successfully"

update_env_var() {
    local key="$1"
    local value="$2"

    # If variable "key=" exists but has no value, update the value of the existing line
    if grep -q "^${key}=$" "$ENV_FILE"; then
        sed -i "s|^${key}=$|${key}=${value}|" "$ENV_FILE"
        log "Updated ${key} (was empty)"
    # If variable "key=" does not exist, append it to the file with value
    elif ! grep -q "^${key}=" "$ENV_FILE"; then
        printf "%s=%s\n" "$key" "$value" >>"$ENV_FILE"
        log "Added ${key} (was missing)"
    fi
}

log "Checking environment variables..."
update_env_var "PUSHER_APP_ID" "$(openssl rand -hex 32)"
update_env_var "PUSHER_APP_KEY" "$(openssl rand -hex 32)"
update_env_var "PUSHER_APP_SECRET" "$(openssl rand -hex 32)"
log "Environment variables check complete"
echo "     Done."

# Make sure openhost network exists
# It is created when starting OpenHost with docker compose
log "Checking Docker network openhost..."
if ! docker network inspect openhost >/dev/null 2>&1; then
    log "Network openhost does not exist, creating..."
    if ! docker network create --attachable --ipv6 openhost 2>/dev/null; then
        log "Failed to create network with IPv6, trying without IPv6..."
        docker network create --attachable openhost 2>/dev/null
        log "Network openhost created without IPv6"
    else
        log "Network openhost created with IPv6 support"
    fi
else
    log "Network openhost already exists"
fi

# Fix SSH directory ownership if not owned by container user UID 9999 (fixes #6621)
# Only changes owner — preserves existing group to respect custom setups
SSH_OWNER=$(stat -c "%u" /data/openhost/ssh 2>/dev/null || echo "unknown")
if [ "$SSH_OWNER" != "9999" ]; then
    log "Fixing SSH directory ownership (was owned by UID $SSH_OWNER)"
    chown -R 9999 /data/openhost/ssh
    chmod -R 700 /data/openhost/ssh
fi

# Ensure logs directory exists and is writable by container user UID 9999
mkdir -p /data/openhost/logs
LOGS_OWNER=$(stat -c "%u" /data/openhost/logs 2>/dev/null || echo "unknown")
if [ "$LOGS_OWNER" != "9999" ]; then
    log "Fixing logs directory ownership (was owned by UID $LOGS_OWNER)"
    chown -R 9999:root /data/openhost/logs
    chmod -R 755 /data/openhost/logs
fi

# Check if Docker config file exists
DOCKER_CONFIG_MOUNT=""
if [ -f /root/.docker/config.json ]; then
    DOCKER_CONFIG_MOUNT="-v /root/.docker/config.json:/root/.docker/config.json"
    log "Docker config mount enabled: /root/.docker/config.json"
fi

log_section "Step 3/6: Building Docker images"
write_status "3" "Building Docker images"
echo ""
echo "3/6 Building Docker images from local source..."
echo "     This may take a while depending on your servers performance."

# Build helper image locally if needed
HELPER_IMAGE="openhost/helper:${LATEST_HELPER_VERSION}"
echo "     - Building helper image..."
log "Building helper image: $HELPER_IMAGE"
if docker build -t "$HELPER_IMAGE" -f "$SOURCE_DIR/docker/coolify-helper/Dockerfile" "$SOURCE_DIR" >>"$LOGFILE" 2>&1; then
    log "Successfully built $HELPER_IMAGE"
else
    log "ERROR: Failed to build $HELPER_IMAGE"
    write_status "error" "Failed to build helper image"
    echo "     ERROR: Failed to build helper image. Aborting upgrade."
    exit 1
fi

# Build all images from compose config
for IMAGE in $IMAGES; do
    if [ -n "$IMAGE" ]; then
        echo "     - Building $IMAGE..."
        log "Building image: $IMAGE"
        if LATEST_IMAGE=${LATEST_IMAGE} docker compose --env-file "$ENV_FILE" $COMPOSE_FILES build --no-cache >>"$LOGFILE" 2>&1; then
            log "Successfully built $IMAGE"
        else
            log "ERROR: Failed to build $IMAGE"
            write_status "error" "Failed to build $IMAGE"
            echo "     ERROR: Failed to build $IMAGE. Aborting upgrade."
            exit 1
        fi
    fi
done

log "All images built successfully"
echo "     All images built successfully."

log_section "Step 4/6: Stopping and restarting containers"
write_status "4" "Stopping containers"
echo ""
echo "4/6 Stopping containers and starting new ones..."
echo "     This step will restart all OpenHost containers."
echo "     Check the log file for details: ${LOGFILE}"

# From this point forward, we need to ensure the script continues even if
# the SSH connection is lost (which happens when openhost container stops)
# We use a subshell with nohup to ensure completion
log "Starting container restart sequence (detached)..."

export LOGFILE STATUS_FILE DOCKER_CONFIG_MOUNT REGISTRY_URL LATEST_HELPER_VERSION LATEST_IMAGE

nohup bash -c '
    log() {
        echo "[$(date "+%Y-%m-%d %H:%M:%S")] $1" >>"$LOGFILE"
    }

    write_status() {
        echo "$1|$2|$(date -Iseconds)" > "$STATUS_FILE"
    }

    # Stop and remove containers
    for container in openhost openhost-db openhost-redis openhost-realtime; do
        if docker ps -a --format "{{.Names}}" | grep -q "^${container}$"; then
            log "Stopping container: ${container}"
            docker stop "$container" >>"$LOGFILE" 2>&1 || true
            log "Removing container: ${container}"
            docker rm "$container" >>"$LOGFILE" 2>&1 || true
            log "Container ${container} stopped and removed"
        else
            log "Container ${container} not found (skipping)"
        fi
    done
    log "Container cleanup complete"

    # Start new containers
    echo "" >>"$LOGFILE"
    echo "============================================================" >>"$LOGFILE"
    log "Step 5/6: Starting new containers"
    echo "============================================================" >>"$LOGFILE"
    write_status "5" "Starting new containers"

    if [ -f /data/openhost/source/docker-compose.custom.yml ]; then
        log "Using custom docker-compose.yml"
        log "Running docker compose up with custom configuration..."
        docker run -v /data/openhost/source:/data/openhost/source -v /var/run/docker.sock:/var/run/docker.sock ${DOCKER_CONFIG_MOUNT} --rm openhost/helper:${LATEST_HELPER_VERSION} bash -c "LATEST_IMAGE=${LATEST_IMAGE} docker compose --env-file /data/openhost/source/.env -f /data/openhost/source/docker-compose.yml -f /data/openhost/source/docker-compose.prod.yml -f /data/openhost/source/docker-compose.custom.yml up -d --remove-orphans --wait --wait-timeout 60" >>"$LOGFILE" 2>&1
    else
        log "Using standard docker-compose configuration"
        log "Running docker compose up..."
        docker run -v /data/openhost/source:/data/openhost/source -v /var/run/docker.sock:/var/run/docker.sock ${DOCKER_CONFIG_MOUNT} --rm openhost/helper:${LATEST_HELPER_VERSION} bash -c "LATEST_IMAGE=${LATEST_IMAGE} docker compose --env-file /data/openhost/source/.env -f /data/openhost/source/docker-compose.yml -f /data/openhost/source/docker-compose.prod.yml up -d --remove-orphans --wait --wait-timeout 60" >>"$LOGFILE" 2>&1
    fi
    log "Docker compose up completed"

    # Final log entry
    echo "" >>"$LOGFILE"
    echo "============================================================" >>"$LOGFILE"
    log "Step 6/6: Upgrade complete"
    echo "============================================================" >>"$LOGFILE"
    write_status "6" "Upgrade complete"
    log "OpenHost upgrade completed successfully"
    log "Version: ${LATEST_IMAGE}"
    echo "" >>"$LOGFILE"
    echo "============================================================" >>"$LOGFILE"
    echo "Upgrade completed: $(date "+%Y-%m-%d %H:%M:%S")" >>"$LOGFILE"
    echo "============================================================" >>"$LOGFILE"

    # Clean up status file after a short delay to allow frontend to read completion
    sleep 10
    rm -f "$STATUS_FILE"
    log "Status file cleaned up"
' >>"$LOGFILE" 2>&1 &

# Give the background process a moment to start
sleep 2
log "Container restart sequence started in background (PID: $!)"
echo ""
echo "5/6 Containers are being restarted in the background..."
echo "6/6 Upgrade process initiated!"
echo ""
echo "=========================================="
echo "   OpenHost upgrade to ${LATEST_IMAGE} in progress"
echo "=========================================="
echo ""
echo "   The upgrade will continue in the background."
echo "   OpenHost will be available again shortly."
echo "   Log file: ${LOGFILE}"
