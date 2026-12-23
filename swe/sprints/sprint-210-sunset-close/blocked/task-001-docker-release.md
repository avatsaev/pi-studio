# Task 001 — One Docker image, no hosted deploy

- **Sprint:** sprints/sprint-210-sunset-close
- **Status:** blocked
- **Type:** chore
- **Area:** docker + scripts
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** sprint-209/task-003, sprint-207/task-004

## Goal
Docker and release tooling cover the daemon only.

## Scope references
- `docker/`
- `scripts/{docker-publish,dokploy-deploy,release}.sh`
- root `package.json`

## What to build
- Delete the relay and web-client Dockerfiles, the nginx template, `dokploy-deploy.sh` and `docker:deploy`.
- The compose file has one service.

## Acceptance criteria
- [ ] `docker compose up --build` starts a healthy daemon.

## Test / verification plan
- Build and start the compose stack on free ports, check `/api/health`, stop it.

## Blocker
Blocked: `docker compose up --build` fails with `no space left on device` (the root filesystem of this machine has 49 MB free). Files are changed; the image was not built.
