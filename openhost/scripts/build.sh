#!/bin/bash
set -e

# OpenHost Build Script
# Builds all required Docker images from local source code

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
VERSION=${1:-latest}

echo "=========================================="
echo "   OpenHost Build - $VERSION"
echo "=========================================="
echo ""

cd "$SOURCE_DIR"

# Build main app image
echo "Building OpenHost app image..."
docker build -f docker/production/Dockerfile -t "openhost/app:$VERSION" .

# Build realtime image
echo "Building OpenHost realtime image..."
docker build -f docker/coolify-realtime/Dockerfile -t "openhost/realtime:$VERSION" .

# Build helper image
echo "Building OpenHost helper image..."
docker build -f docker/coolify-helper/Dockerfile -t "openhost/helper:$VERSION" .

echo ""
echo "=========================================="
echo "   Build Complete"
echo "=========================================="
echo ""
echo "Images built:"
echo "  - openhost/app:$VERSION"
echo "  - openhost/realtime:$VERSION"
echo "  - openhost/helper:$VERSION"
echo ""
echo "To start OpenHost, run:"
echo "  bash scripts/install.sh"
echo ""
