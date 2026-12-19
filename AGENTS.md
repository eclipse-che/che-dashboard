# AI Agent Guidelines for Eclipse Che Dashboard

This document provides context and guidelines for AI coding assistants working on the Eclipse Che Dashboard project.

## Project Overview

Eclipse Che Dashboard is the web-based user interface for Eclipse Che, a Kubernetes-native IDE platform. The dashboard provides:

- Workspace management (create, start, stop, delete)
- Factory flow for creating workspaces from Git repositories
- User preferences and settings (git config, SSH keys, PATs, container registries, AI provider keys, device auth tokens)
- AI tools / assistant integration
- Workspace backup and restore
- Integration with DevWorkspace API

For a full feature and API reference, see [`openspec/project.md`](openspec/project.md).

## Technology Stack

- **Frontend**: React 18, TypeScript, PatternFly 6
- **Backend**: Node.js, Fastify, TypeScript
- **State Management**: Redux Toolkit
- **Build**: Webpack, Yarn workspaces (monorepo)
- **Testing**: Jest, React Testing Library

## Project Structure

```text
packages/
├── common/                 # Shared types and utilities
├── dashboard-backend/      # Node.js/Fastify backend
└── dashboard-frontend/     # React frontend
```

## Common Dev Commands

- **Install dependencies**: `yarn install`
- **Build all packages**: `yarn build`
- **Run tests**: `yarn test`
- **Lint**: `yarn lint` (or `yarn lint:fix`)
- **Format**: `yarn format` (or `yarn format:fix`)
- **License check**: `yarn license:generate`
- **Start local dev**: `yarn start`

## API Patterns

### Backend Services

The backend uses `@kubernetes/client-node` to interact with Kubernetes APIs:

- **DevWorkspace API**: CRUD operations for DevWorkspace custom resources
- **Core V1 API**: Secrets, ConfigMaps, Pods, Events
- **Custom Objects API**: CheCluster, DevWorkspaceTemplates

### Frontend Services

- **Axios** for HTTP requests to backend
- **WebSocket** for real-time updates (workspace status, logs)

## Project Conventions

- **TypeScript strict mode**: All code must pass strict type checking
- **ESLint + Prettier**: Follow existing code style
- **Test coverage**: New features should include tests
- **Copyright headers**: All source files must have EPL-2.0 headers
- **Absolute imports**: ALWAYS use absolute imports with `@/` alias (never use relative imports like `./` or `../`)
- **No `any` type**: NEVER use `any` or cast to `any`. Use proper types, type guards, `unknown`, or specific interfaces instead. If an external API returns an untyped value, define an interface or use an existing type guard (e.g., `isKubeClientError()` from `@eclipse-che/common`).
- **Error handling**: use typed error classes with status codes instead of string matching:

```typescript
export class GitClientError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'GitClientError';
  }
}

// In route handler:
const statusCode = e instanceof GitClientError ? e.statusCode : 500;
reply.status(statusCode).send(helpers.errors.getMessage(e));
```

## Commit Conventions

- Subject line ≤ 50 chars, conventional commits: `type(scope): short description`
- Common types: `fix`, `feat`, `chore`, `refactor`, `test`, `docs`
- Only these trailers are permitted:

```
Assisted-by: {AGENT_NAME}
Signed-off-by: {AUTHOR_NAME} <{AUTHOR_EMAIL}>
```

- `{AGENT_NAME}` — specific agent name, e.g. `Claude Sonnet 4.6`.
- `{AUTHOR_NAME}` / `{AUTHOR_EMAIL}` — from `git config user.name` / `git config user.email`.
- **Do NOT add:** `Made-with`, `Co-authored-by`, or duplicate trailers.
- **Do NOT add** AI explanation comments inside source code (substantial generated code still needs
  the marking comment required by `redhat-compliance-and-responsible-ai.md`).
- **On amend:** always pass the full message with `-m "..."` so trailers are not stacked.

Example:

```
fix(ui): prevent error message from overflowing the ErrorReporter widget

Assisted-by: Claude Sonnet 4.6
Signed-off-by: Jane Developer <jane@example.com>
```

## Surgical Change Workflow

When making surgical changes to one or few files, **ALWAYS** follow this workflow in order:

### 1. Run Unit Tests for Updated Files

Run tests for the specific files you modified:

**From package directory:**

```bash
yarn test --testPathPatterns <test-file-name>
```

**From project root:**

```bash
yarn workspace @eclipse-che/dashboard-frontend test --testPathPatterns <test-file-name>
# or
yarn workspace @eclipse-che/dashboard-backend test --testPathPatterns <test-file-name>
```

**Fix all test failures before proceeding to step 2.**

### 2. Run Formatter

**From package directory or project root:**

```bash
yarn format:fix
```

**Fix all formatting issues before proceeding to step 3.**

### 3. Run Linter

**From package directory or project root:**

```bash
yarn lint:fix
```

**Fix all linting issues before completing the change.**

### Single-file lint and type-check

To check a single file without running the full suite:

```bash
# Lint a single file
yarn eslint path/to/file.ts

# Type-check a single file
yarn tsc --noEmit path/to/file.ts
```

### Important Notes

- **Sequential**: Complete each step and fix all failures before moving to the next
- **No skipping**: All three steps are mandatory for every surgical change
- **Fix immediately**: Do not defer fixing test, format, or lint failures

## Pre-commit and Pre-push Checks

**Before each commit** (fast — run every time):

```bash
yarn lint:fix
yarn format:fix
yarn workspace @eclipse-che/dashboard-frontend test --testPathPatterns="ComponentName" --no-cache
```

**Before pushing / opening a PR** (full suite):

```bash
yarn build
yarn test
```

**This is mandatory for ALL branches, including pure dependency upgrades.** Dep upgrades routinely
cause test suite failures (new API shapes, changed exports, peer dep mismatches) that only appear
in CI if not caught locally first. Always run `yarn build && yarn test` before any `git push`.

### Updating snapshots

When rendering changes break existing snapshots:

```bash
yarn workspace @eclipse-che/dashboard-frontend test --testPathPatterns="ComponentName" --updateSnapshot
```

Always verify the snapshot diff makes sense before committing.

## Dependency Changes — License Regeneration

When `package.json` or `yarn.lock` changes:

```bash
yarn license:generate
```

If it exits with **"UNRESOLVED dependencies"**, add the missing package to `.deps/EXCLUDED/dev.md`
(dev dep) or `.deps/EXCLUDED/prod.md` (runtime dep):

```markdown
| `package-name@X.Y.Z` | [clearlydefined](https://clearlydefined.io/definitions/npm/npmjs/-/package-name/X.Y.Z) |
```

Then re-run `yarn license:generate`. Remove entries for packages no longer in `yarn.lock`.

## Git Workflow Patterns

### Squash all branch commits into one

```bash
git reset $(git merge-base origin/main HEAD)
git add -A
git commit -m "feat: ..."
```

### Strip forbidden trailers from new local commits (not yet pushed)

Use only on commits that have never been pushed. Once a branch has a remote tracking branch, use
`git rebase -i` to reword commit messages instead.

```bash
FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch -f --msg-filter \
  'sed "/^Made-with:/d; /^Co-authored-by:/d"' \
  -- HEAD~1..HEAD

git update-ref -d refs/original/refs/heads/$(git branch --show-current)
```

Note: `--msg-filter` only rewrites commit messages — no stash needed.

### Resolve .deps merge conflicts

```bash
git checkout --theirs .deps/EXCLUDED/dev.md .deps/EXCLUDED/prod.md
git add .deps/EXCLUDED/dev.md .deps/EXCLUDED/prod.md
```

Then re-run `yarn license:generate` after the rebase continues.

## Testing Changes on a Cluster

### MANDATORY: Compile TypeScript before building the Docker image

The Dockerfile (`build/dockerfiles/skaffold.Dockerfile`) copies **compiled artifacts** from `lib/`, not the TypeScript source. Editing `.ts` files and running the Docker build without compiling first silently produces an image with stale code — no error is raised.

Always compile the changed package before building:

```bash
# Backend changes
yarn workspace @eclipse-che/dashboard-backend build

# Frontend changes
yarn workspace @eclipse-che/dashboard-frontend build

# Both
yarn build
```

Then build and push the image using `run/build-multiarch.sh`. Always build for **both** `linux/amd64` and `linux/arm64` — a single-arch image will fail on nodes with a different architecture:

```bash
export IMAGE_REGISTRY_HOST=<your-registry-host>   # e.g. quay.io, ghcr.io, your private registry
export IMAGE_REGISTRY_USER_NAME=<your-username-or-org>
export PLATFORMS=linux/amd64,linux/arm64
./run/build-multiarch.sh
```

Use `run/patch.sh` to update the dashboard image on the cluster after pushing.

### Use a unique image tag when iterating

If you push a new build under an existing tag, nodes with `imagePullPolicy: IfNotPresent` (the default) will silently reuse the cached image. Deleting a pod does **not** force a fresh pull from the registry — the node cache persists.

Either:

- Use a fresh unique tag per build (e.g., append a timestamp or iteration counter), **or**
- Set `imagePullPolicy: Always` in the operator CR before deploying (see below)

### Patch the CheCluster CR, not the Deployment directly

The dashboard Deployment (named `devspaces-dashboard` or `che-dashboard` depending on the product) is managed by the CheCluster operator. Any direct `kubectl/oc patch deploy` is silently reverted within seconds by the operator's reconcile loop.

All spec changes — image, imagePullPolicy, env vars — must go through the CheCluster CR. Use `run/patch.sh` for the common case of updating the image alone. For other changes such as `imagePullPolicy`, patch the CR directly:

```bash
# Find the CheCluster CR name and namespace first:
kubectl get checluster --all-namespaces

# Then patch — adjust CR name, namespace, and container name to match your deployment:
kubectl patch checluster <cr-name> -n <namespace> --type=json \
  -p='[{"op":"replace","path":"/spec/components/dashboard/deployment/containers/0","value":{"name":"che-dashboard","image":"<image>","imagePullPolicy":"Always"}}]'
```

### Do not use background agents for Docker or cluster commands

Background agents cannot respond to interactive `dangerouslyDisableSandbox` permission prompts. Docker builds, `kubectl`, and `oc` commands that need sandbox bypass must be run directly in the main session, not delegated to a background agent.

## Red Hat Compliance and Responsible AI Rules

See `./redhat-compliance-and-responsible-ai.md`.

## Project Documentation

- **[`openspec/project.md`](openspec/project.md)** — full feature list, frontend/backend architecture, all API endpoints, and security notes. Keep it up to date when adding new routes or features.

## Package Guidelines

Frontend UI conventions (PatternFly 6, CSS, accessibility, AI features) live in
[`packages/dashboard-frontend/AGENTS.md`](packages/dashboard-frontend/AGENTS.md).

## Project Skills (Claude Code)

Project-specific skills live in `.claude/skills/`. Use `/skill-name` to invoke:

- **`commit-message`** — write a human-style commit message: subject line, optional body, trailers
- **`manage-resolutions`** — audit `resolutions` in `package.json`: find orphans and stale pins, safely remove them one at a time with `yarn install` diff verification
- **`fix-cve-dep`** — upgrade a vulnerable npm dependency, check ClearlyDefined, regenerate `.deps/` files, commit and push
- **`rebase-to-main`** — rebase branch onto latest main, resolve `.deps/` conflicts, regenerate licenses, force-push
- **`fix-pr-feedback`** — fetch GitHub PR review comments, triage fixed vs open, apply fixes, push
- **`check-coverage`** — run coverage for changed packages, identify uncovered code, write missing tests; run before `pr-description`
- **`pr-test-section`** — write the "Is it tested? How?" section: choose the right template (deploy+verify, unit tests, dep upgrade, N/A) based on change type
- **`pr-description`** — generate a PR description and save to `openspec/docs/` (always run `check-coverage` first)
