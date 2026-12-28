# ADR-002: Terminal access to OpenShell sandboxes via Kubernetes exec

- **Status:** Draft
- **Date:** 2026-12-24
- **PR:** [#1755](https://github.com/eclipse-che/che-dashboard/pull/1755)

## Context

The Agent Space MVP ([eclipse-che/che#24030](https://github.com/eclipse-che/che/issues/24030)) gives users OpenShell agent sandboxes (DevWorkspaces with `controller.devfile.io/workload-kind: openshell`). Two tabs need an interactive PTY from the browser into the sandbox pod: **Agent** (the harness TUI) and **Terminal** (a shell).

Constraints, verified against the DWO source (`90af0e5c`, 2026-12-23) and [devfile/devworkspace-operator#1755](https://github.com/devfile/devworkspace-operator/pull/1755) / [#1757](https://github.com/devfile/devworkspace-operator/pull/1757):

- The dashboard backend must act as the requesting user. Every dashboard route receives a per-request Bearer token injected by the Che gateway's oauth2-proxy. The dashboard service account must never be used for user-facing exec: DWO's cluster-wide exec validating webhook (`failurePolicy: Fail`) restricts exec into labeled devworkspace pods to the workspace creator, and the service account is nobody's creator.
- Che namespace editors already hold `pods/exec` (`eclipse-che-edit` ClusterRole). No new RBAC is needed if the user's own token is used.
- The webhook reads pod labels only: a pod without `controller.devfile.io/devworkspace_id` is allowed through ("not a devworkspace related pod"). OpenShell creates the sandbox pod, and it is expected to be unlabeled, so exec passes on RBAC alone.
- `restricted-access` is not enforced for the openshell workload kind (#1757), so the webhook adds no isolation for sandbox pods.
- #1757 adds two DevWorkspace annotations, `controller.devfile.io/openshell-sandbox` and `controller.devfile.io/openshell-workspace`, naming the sandbox and its pod, so the dashboard can resolve the target pod server-side without label selectors.
- The OpenShell gateway's OIDC credentials are operator-owned (#1755). The dashboard cannot and must not hold them.

## Options considered

### 1. Kubernetes `pods/exec` with the user's per-request token

Browser WebSocket to a dedicated dashboard-backend route, which execs into the sandbox pod with the caller's token.

- **Pros:** no new RBAC, no new credentials, no DWO changes. Grants nothing beyond what `kubectl exec` already grants the user. `@kubernetes/client-node` ships the exec plumbing with resize; che-machine-exec is a working reference implementation.
- **Cons:** the browser cannot set an `Authorization` header on a WebSocket upgrade, so authentication rides the gateway's cookie bridge and needs an Origin/Host allowlist. Exec is pinned to one backend replica. The dashboard's own per-connection authorization is load-bearing, because the DWO webhook does not restrict sandbox pods.

### 2. ttyd as an editor plugin

- **Pros:** self-contained terminal server.
- **Cons:** needs its own Service/route, which nothing provisions (#1757 provisions neither). A second ingress path to the sandbox that bypasses the dashboard's authorization model.

### 3. Relay through the OpenShell gateway

- **Pros:** the gateway is the supervised path; a gateway exec would inherit confinement by construction.
- **Cons:** its OIDC credentials are operator-owned (#1755). Holding them in the dashboard would violate the act-as-the-user rule and give the dashboard operator-level access to every sandbox.

### 4. Propagate the Sandbox CR labels to the pod

A variant of option 1 that would make the creator-only webhook branch apply.

- **Pros:** exec would be restricted to the creator by DWO's webhook.
- **Cons:** a pod gaining `devworkspace_id` enters DWO's mutating-webhook ObjectSelector and receives mutation intended for devworkspace pods, unverified for openshell. Partial propagation (`devworkspace_id` without `creator`) denies exec for everyone, the owner included. Pod annotations avoid both webhooks and are the safer upstream ask if pod provenance is needed.

## Decision

**Option 1: `pods/exec` with the user's per-request token.**

Browser WebSocket -> dedicated dashboard-backend route -> `pods/exec` into the sandbox pod. The backend resolves the target server-side on every connection: fetch the DevWorkspace with the caller's token in the caller's namespace, read the `controller.devfile.io/openshell-sandbox` annotation, get that pod in the same namespace. The client supplies only the workspace identity. The `os-supervisor-*` pod is refused. Audit-grade connect/disconnect/denial logs, idle timeout, per-user session caps, teardown when the annotation changes.

Release (not build) is gated on Che security sign-off of the threat model.

## Consequences

### Positive

- Zero privilege amplification: the path grants nothing beyond the user's existing `pods/exec` RBAC.
- No new cluster-wide RBAC, no stored credentials, no dependency on DWO changes.
- Per-user namespaces in Che mean RBAC scopes exec to the pod's owner.

### Negative

- The DWO webhook provides no isolation for sandbox pods; the dashboard's per-connection authorization is the only gate and must be tested as such (cross-namespace rejection, supervisor refusal, no client-supplied pod).
- Terminal availability is coupled to DWO webhook uptime (`failurePolicy: Fail` denies all exec when DWO is down).
- If OpenShell later propagates `devworkspace_id` without `creator`, exec breaks for everyone; monitored in the relay spike.
- `seccompProfile` is inherited by exec, Landlock is not. If OpenShell's confinement is per-process, the Terminal tab is a plain shell outside the agent's supervised domain. The attach mechanism (spike question) must either preserve confinement (tmux under supervision) or the UI must say plainly what the terminal is.
- Token expiry or revocation needs an explicit session kill-switch; established streams do not die on their own.

### Open items (owned by the relay spike)

- Supervision verdict: is confinement inherited by `pods/exec`?
- Attach mechanism: tmux/screen in the harness image vs an ephemeral `sh` PTY per connection.
- Annotation and pod-name stability across restarts; backfill for pre-#1757 DevWorkspaces.
- Che security sign-off on the threat model.

## Links

- [eclipse-che/che#24030](https://github.com/eclipse-che/che/issues/24030) - Agent Space MVP
- [eclipse-che/che#24024](https://github.com/eclipse-che/che/issues/24024) - parent epic
- [devfile/devworkspace-operator#1755](https://github.com/devfile/devworkspace-operator/pull/1755) - OpenShell configuration, operator-owned gateway client
- [devfile/devworkspace-operator#1757](https://github.com/devfile/devworkspace-operator/pull/1757) - OpenShell workspaces, annotations, Sandbox CR labels
- che-machine-exec - reference relay implementation
