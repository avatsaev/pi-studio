#!/usr/bin/env bash
# Build the Pi-Studio daemon Docker image from local monorepo source and push it to its Docker Hub
# repo under the `avatsaev` namespace.
#
# - Builds the image (build context is the repo root — workspace deps resolve there).
# - Tags it `avatsaev/pi-studio-daemon:latest` (plus `:<tag>` if `--tag` is given) and pushes both.
#
# Usage:
#   scripts/docker-publish.sh                  # build + push :latest
#   scripts/docker-publish.sh --tag 0.0.12      # also tag + push :0.0.12 alongside :latest
#   scripts/docker-publish.sh --dry-run         # build, skip the actual push
#   scripts/docker-publish.sh --no-build        # skip the build step, push the existing image
#   scripts/docker-publish.sh --install-gh      # bundle the GitHub CLI into the image
#
# Requires: docker logged in (`docker login`) with push access to the `avatsaev/*` repo below.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

IMAGE=pi-studio-daemon
REPO=avatsaev/pi-studio-daemon

DRY_RUN=false
BUILD=true
INSTALL_GH=false
EXTRA_TAG=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=true; shift ;;
    --no-build) BUILD=false; shift ;;
    --install-gh) INSTALL_GH=true; shift ;;
    --tag)
      [[ $# -ge 2 ]] || { echo "--tag requires a value" >&2; exit 1; }
      EXTRA_TAG="$2"
      shift 2
      ;;
    --tag=*) EXTRA_TAG="${1#--tag=}"; shift ;;
    *)
      echo "Unknown argument: $1" >&2
      echo "Usage: $0 [--tag <version>] [--dry-run] [--no-build] [--install-gh]" >&2
      exit 1
      ;;
  esac
done

log() { printf '\n\033[1;36m==> %s\033[0m\n' "$1"; }
die() { printf '\033[1;31mError: %s\033[0m\n' "$1" >&2; exit 1; }

command -v docker >/dev/null || die "docker is required"

log "Checking docker auth"
DOCKER_USER="$(docker info 2>/dev/null | sed -n 's/^ *Username: *//p')"
if [[ -z "$DOCKER_USER" ]]; then
  die "not logged into Docker Hub — run 'docker login' first"
fi
echo "Logged in as $DOCKER_USER"

# --- Build --------------------------------------------------------------------------------------

if [[ "$BUILD" == true ]]; then
  log "Building $IMAGE (INSTALL_GH=$INSTALL_GH)"
  docker build -f docker/daemon.Dockerfile --build-arg "INSTALL_GH=$INSTALL_GH" -t "$IMAGE" .
else
  log "Skipping build (--no-build) — using the existing local image"
  docker image inspect "$IMAGE" >/dev/null 2>&1 || die "local image '$IMAGE' not found — build it first or drop --no-build"
fi

# --- Tag + push ----------------------------------------------------------------------------------

log "Tagging image"
docker tag "$IMAGE" "$REPO:latest"
echo "$IMAGE -> $REPO:latest"
if [[ -n "$EXTRA_TAG" ]]; then
  docker tag "$IMAGE" "$REPO:$EXTRA_TAG"
  echo "$IMAGE -> $REPO:$EXTRA_TAG"
fi

if [[ "$DRY_RUN" == true ]]; then
  log "Dry run complete — image built and tagged locally. Nothing was pushed."
  exit 0
fi

log "Pushing to Docker Hub"
docker push "$REPO:latest"
if [[ -n "$EXTRA_TAG" ]]; then
  docker push "$REPO:$EXTRA_TAG"
fi

log "Pushed $REPO:latest${EXTRA_TAG:+ and :$EXTRA_TAG}"
