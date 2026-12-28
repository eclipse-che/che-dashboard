/*
 * Copyright (c) 2018-2025 Red Hat, Inc.
 * This program and the accompanying materials are made
 * available under the terms of the Eclipse Public License 2.0
 * which is available at https://www.eclipse.org/legal/epl-2.0/
 *
 * SPDX-License-Identifier: EPL-2.0
 *
 * Contributors:
 *   Red Hat, Inc. - initial API and implementation
 */

import {
  V1alpha2DevWorkspaceSpecTemplateCommands,
  V1alpha2DevWorkspaceSpecTemplateComponents,
} from '@devfile/api';
import { api } from '@eclipse-che/common';

import devfileApi from '@/services/devfileApi';
import { Workspace } from '@/services/workspace-adapter';

type DevWorkspaceComponent = V1alpha2DevWorkspaceSpecTemplateComponents;
type DevWorkspaceCommand = V1alpha2DevWorkspaceSpecTemplateCommands;

/** Attribute key used to mark dashboard-managed AI tool components and commands. */
export const ADMIN_MANAGEABLE_ATTRIBUTE = 'che.eclipse.org/admin-manageable';

/**
 * Annotation key used to track pending cleanup commands.
 * Stores a comma-separated list of tool slugs whose cleanup commands
 * have not yet executed. After one start cycle (the cleanup runs during
 * postStart), sanitizeStaleAiTools removes the slug from this annotation
 * and deletes the cleanup command.
 */
export const PENDING_CLEANUP_ANNOTATION = 'che.eclipse.org/pending-ai-cleanup';

/**
 * The PATH older dashboards wrote onto the editor container when the devfile declared none.
 *
 * Kept only so we can recognize and undo it: a container `env` PATH replaces the image's
 * `ENV PATH` rather than extending it, which dropped go, cargo, gcloud and the rest on UDI.
 * Nothing generates it any more — see `removeGeneratedPathEnv`.
 */
export const LEGACY_GENERATED_PATH_VALUE =
  '/injected-tools/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

/**
 * Marks a container whose PATH came from the devfile and we only prepended to.
 *
 * A devfile declaring the bare default turns into `LEGACY_GENERATED_PATH_VALUE` once we
 * prepend, so the value alone cannot tell the two apart. `removeGeneratedPathEnv` skips
 * anything carrying this attribute.
 */
export const DEVFILE_AUTHORED_PATH_ATTRIBUTE = 'che.eclipse.org/devfile-authored-path';

/** The same value without the injected-tools entry — i.e. a bare default PATH. */
const DEFAULT_PATH_WITHOUT_INJECTED_TOOLS = LEGACY_GENERATED_PATH_VALUE.replace(
  '/injected-tools/bin:',
  '',
);

/**
 * A spec change plus the minimal JSON Patch that applies it.
 *
 * `workspace` is a clone, for chaining into the next pass. `ops` are index-based against the
 * workspace passed in and carry a `test` op so a concurrent edit fails the patch instead of
 * hitting the wrong element. Sending these beats replacing the whole `/spec/template`, which
 * would clobber an unrelated devfile edit.
 */
export type AiToolSpecChange = {
  workspace: devfileApi.DevWorkspace;
  ops: api.IPatch[];
};

/**
 * Strips the tag or digest suffix from a container image reference.
 * e.g. 'quay.io/example/claude-code:next' → 'quay.io/example/claude-code'
 *      'quay.io/example/claude-code@sha256:abc' → 'quay.io/example/claude-code'
 */
export function stripImageTag(image: string): string {
  // Remove digest first (@sha256:...), then tag (:...)
  const atIdx = image.indexOf('@');
  if (atIdx !== -1) {
    return image.substring(0, atIdx);
  }
  const colonIdx = image.lastIndexOf(':');
  // Avoid stripping port numbers (e.g. 'registry:5000/repo')
  if (colonIdx !== -1 && !image.substring(colonIdx).includes('/')) {
    return image.substring(0, colonIdx);
  }
  return image;
}

/**
 * Extracts a Kubernetes-compatible slug from the injector image name.
 * e.g. 'quay.io/example/claude-code:next' → 'claude-code'
 */
export function getToolSlug(tool: api.AiToolDefinition): string {
  const imagePath = tool.injectorImage.split(':')[0];
  const lastSegment = imagePath.split('/').pop();
  return lastSegment ?? tool.binary;
}

/** Command IDs used for a given tool slug */
export function toolCommandIds(slug: string): {
  install: string;
  symlink: string;
  run: string;
  cleanup: string;
} {
  return {
    install: `install-${slug}`,
    symlink: `symlink-${slug}`,
    run: `run-${slug}`,
    cleanup: `cleanup-${slug}`,
  };
}

/**
 * Returns the injected AI tool IDs and their active versions in one pass over
 * the workspace components. Use this when both values are needed together to
 * avoid iterating the component list twice.
 */
export function getInjectedAiToolInfo(
  workspace: Workspace,
  allTools: api.AiToolDefinition[],
): { ids: string[]; versions: Record<string, string> } {
  const components: Array<{ name?: string; container?: { image?: string } }> =
    (workspace.ref.spec?.template?.components as Array<{
      name?: string;
      container?: { image?: string };
    }>) ?? [];
  const ids: string[] = [];
  const versions: Record<string, string> = {};
  for (const comp of components) {
    const image: string = comp.container?.image ?? '';
    const tool = allTools.find(t => stripImageTag(t.injectorImage) === stripImageTag(image));
    if (tool && !ids.includes(tool.providerId)) {
      ids.push(tool.providerId);
      // Extract the tag from the actual injected image.
      // For digest-pinned images (e.g. quay.io/example/claude-code@sha256:abc123) the
      // regex extracts the hash after "sha256:" as the "version". This means a digest→tag
      // (or tag→digest) upgrade will always look like a version change and re-enable Save.
      // That is intentional: the operation is idempotent, and digest versions are treated
      // opaquely — no attempt is made to normalise them to a canonical form.
      const tagMatch = image.match(/:([^:@]+)$/);
      versions[tool.providerId] = tagMatch ? tagMatch[1] : tool.tag;
    }
  }
  return { ids, versions };
}

/**
 * Returns all toolIds of AI tools injected into this workspace.
 * Detects by matching the injectorImage from any known tool in `allTools`.
 */
export function getInjectedAiToolIds(
  workspace: Workspace,
  allTools: api.AiToolDefinition[],
): string[] {
  return getInjectedAiToolInfo(workspace, allTools).ids;
}

/**
 * Returns a map of providerId → injected tag for all injected AI tools.
 * Used to detect which version of a tool is currently in the workspace.
 */
export function getInjectedAiToolVersions(
  workspace: Workspace,
  allTools: api.AiToolDefinition[],
): Record<string, string> {
  return getInjectedAiToolInfo(workspace, allTools).versions;
}

/**
 * Returns the display names of all injected AI tools.
 */
export function getInjectedAiToolNames(
  workspace: Workspace,
  allTools: api.AiToolDefinition[],
): string[] {
  const toolIds = getInjectedAiToolIds(workspace, allTools);
  return toolIds
    .map(id => allTools.find(t => t.providerId === id)?.name)
    .filter((name): name is string => name !== undefined);
}

/**
 * Finds the name of the first user container (not an injector).
 */
function findEditorComponentName(
  components: Array<{ name?: string; container?: object; volume?: object }>,
): string | undefined {
  for (const c of components) {
    if (c.container && c.name && !c.name.endsWith('-injector')) {
      return c.name;
    }
  }
  return undefined;
}

/**
 * Removes the `node` symlink a pre-fix bundle injection left in `/injected-tools/bin`.
 *
 * Only a link into `/injected-tools` is ever removed. A devfile can mount its own
 * `injected-tools` volume and put a `node` link to, say, `/opt/workspace-node/bin/node`
 * there; `test -L` alone would delete it. `readlink` on anything that is not a symlink
 * prints nothing, so a real binary never matches either. A dangling link to a bundle dir
 * we already deleted still matches its target prefix and goes.
 */
function buildStaleNodeCleanup(): string {
  return (
    `{ case "$(readlink /injected-tools/bin/node 2>/dev/null)" in ` +
    `/injected-tools/*) rm -f /injected-tools/bin/node;; esac; true; }`
  );
}

/**
 * Builds the postStart command line that sets up PATH and (for bundle tools) a symlink.
 *
 * init pattern:   binary is already at /injected-tools/bin/<binary> — no symlink needed.
 * bundle pattern: binary is at /injected-tools/<toolId>/bin/<binary> — symlink into /injected-tools/bin/.
 */
function buildPostStartCommandLine(tool: api.AiToolDefinition): string {
  const { binary, pattern, setupCommand } = tool;
  const slug = getToolSlug(tool);

  const exportLine = 'export PATH="/injected-tools/bin:$PATH"';
  // rc files only cover interactive shells.
  const rcSetup =
    `for rc in "$HOME/.bashrc" "$HOME/.profile"; do ` +
    `grep -q injected-tools "$rc" 2>/dev/null || echo '${exportLine}' >> "$rc" 2>/dev/null; ` +
    `done; true`;
  // ...so also link into ~/.local/bin, which the image puts on PATH for every process.
  // That is what makes the tool resolvable from an extension or a devfile exec command,
  // not just from a terminal. Best-effort: $HOME may be read-only.
  // Never overwrite what is already there. A binary the user installed themselves would be
  // clobbered by `ln -sf` and cleanup could not put it back, so only create when absent.
  const localBin = `"$HOME/.local/bin/${binary}"`;
  const localBinLink =
    `{ mkdir -p "$HOME/.local/bin" && ` +
    `{ test -e ${localBin} || test -L ${localBin} || ` +
    `ln -s /injected-tools/bin/${binary} ${localBin}; }; true; } 2>/dev/null`;
  // UDI and the other stock images put ~/.local/bin on PATH, but a custom image need not.
  // Probe the container PATH rather than assume: if neither /injected-tools/bin nor
  // ~/.local/bin is on it, fall back to the first writable directory that is, so the tool
  // still resolves from a non-interactive exec. Same never-overwrite rule as above.
  const fallbackLink =
    `{ case ":$PATH:" in *:/injected-tools/bin:*|*:"$HOME/.local/bin":*) ;; *) ` +
    `( IFS=:; for d in $PATH; do ` +
    `test -d "$d" && test -w "$d" && ` +
    `{ test -e "$d/${binary}" || test -L "$d/${binary}" || ` +
    `ln -s /injected-tools/bin/${binary} "$d/${binary}"; } && break; ` +
    `done ); ;; esac; true; } 2>/dev/null`;
  const pathSetup = `${rcSetup}; ${localBinLink}; ${fallbackLink}; true`;

  let mainCmd: string;
  if (pattern === 'init') {
    // Binary already at /injected-tools/bin/<binary>, just ensure PATH
    mainCmd = pathSetup;
  } else {
    // Symlink bundle binary into /injected-tools/bin/.
    // Bundled dependencies (e.g. node) stay internal — exposing them shadows system binaries.
    const bundleDir = `/injected-tools/${slug}/bin`;
    const symlinkTarget = `${bundleDir}/${binary}`;
    // /injected-tools is persistent, so pre-fix workspaces still carry the old `node`
    // symlink. Drop it on start or it shadows the workspace runtime forever.
    const staleNodeCleanup = buildStaleNodeCleanup();
    mainCmd = `mkdir -p /injected-tools/bin && ${staleNodeCleanup} && ln -sf ${symlinkTarget} /injected-tools/bin/${binary} && ${pathSetup}`;
  }

  // SECURITY NOTE: setupCommand is sourced from an admin-managed ConfigMap.
  // If this ever accepts user input, it must be sanitized to prevent command injection.
  // setupCommand is best-effort (e.g. creating config dirs); it must not block
  // the critical symlink/PATH setup even if it fails (e.g. read-only $HOME).
  return setupCommand ? `{ ${setupCommand}; } 2>/dev/null; ${mainCmd}` : mainCmd;
}

/**
 * Builds the cleanup command line that removes stale binaries from the shared volume
 * when a tool is removed from the workspace. Runs in the background (nohup ... &)
 * so it never blocks or freezes workspace startup. If a removal fails, the command
 * is idempotent and will retry on the next start.
 */
function buildCleanupCommandLine(tool: api.AiToolDefinition): string {
  const { binary, pattern } = tool;
  const slug = getToolSlug(tool);

  const parts: string[] = [];
  parts.push(`rm -f /injected-tools/bin/${binary}`);
  parts.push(`rm -f /injected-tools/bin/${binary}-bin`);
  // Drop our ~/.local/bin link too, but only if it still points at the tool we injected —
  // never touch a binary the user installed there themselves.
  parts.push(
    `{ test "$(readlink "$HOME/.local/bin/${binary}" 2>/dev/null)" = /injected-tools/bin/${binary} && ` +
      `rm -f "$HOME/.local/bin/${binary}"; true; }`,
  );
  // And the PATH fallback link, wherever setup decided to put it. Same rule: only a link
  // that still points at our binary.
  parts.push(
    `{ ( IFS=:; for d in $PATH; do ` +
      `test "$(readlink "$d/${binary}" 2>/dev/null)" = /injected-tools/bin/${binary} && ` +
      `rm -f "$d/${binary}"; done ); true; }`,
  );
  if (pattern === 'bundle') {
    parts.push(`rm -rf /injected-tools/${slug}`);
    // Pre-fix workspaces still have `node` on the persistent volume; removing the bundle
    // dir would leave it dangling in PATH.
    parts.push(buildStaleNodeCleanup());
  }
  // Bundled dependencies are not symlinked into /injected-tools/bin any more;
  // 'rm -rf /injected-tools/<slug>' above takes the whole bundle including its
  // node, and a link left by an older release is dropped on the next postStart
  // Run in background so it never blocks workspace startup
  return `nohup sh -c '${parts.join(' && ')}' >/dev/null 2>&1 &`;
}

export type AddAiToolOptions = {
  /**
   * Set when the spec being patched is a devfile that has not been created yet.
   *
   * Only the creation caller knows that, and only it can vouch for the PATH: anything the
   * container declares at that point came from the devfile author. Without the flag a PATH
   * that already carries `/injected-tools/bin` is left unmarked, because on an existing
   * workspace that prefix is just as likely to be one an old dashboard generated — and that
   * one has to stay migratable.
   */
  freshDevfile?: boolean;
};

/**
 * Returns a cloned DevWorkspace spec with the given AI tool injector added.
 *
 * preStart  → install-{toolId}  apply command  (copies binary via init container)
 * postStart → symlink-{toolId}  exec command   (creates /injected-tools/bin symlink + PATH)
 *
 * Accepts either a Workspace adapter or a raw DevWorkspace object.
 */
export function addAiToolToWorkspace(
  workspaceOrDevWorkspace: Workspace | devfileApi.DevWorkspace,
  toolId: string,
  allTools: api.AiToolDefinition[],
  tag?: string,
  options?: AddAiToolOptions,
): devfileApi.DevWorkspace {
  const tool =
    (tag ? allTools.find(t => t.providerId === toolId && t.tag === tag) : undefined) ??
    allTools.find(t => t.providerId === toolId);
  if (!tool) {
    throw new Error(`Unknown AI tool: ${toolId}`);
  }

  const slug = getToolSlug(tool);
  const raw =
    'ref' in workspaceOrDevWorkspace ? workspaceOrDevWorkspace.ref : workspaceOrDevWorkspace;
  const cloned: devfileApi.DevWorkspace = JSON.parse(JSON.stringify(raw));
  const template = cloned.spec.template;
  template.components = template.components ?? [];
  template.commands = template.commands ?? [];

  const compName = `${slug}-injector`;
  const {
    install: installCmdId,
    symlink: symlinkCmdId,
    run: runCmdId,
    cleanup: cleanupCmdId,
  } = toolCommandIds(slug);

  // Remove existing injector for this tool (idempotent)
  template.components = template.components.filter(c => c.name !== compName);
  template.commands = template.commands.filter(
    (c: { id?: string }) =>
      c.id !== installCmdId && c.id !== symlinkCmdId && c.id !== runCmdId && c.id !== cleanupCmdId,
  );
  if (template.events?.preStart) {
    template.events.preStart = template.events.preStart.filter((e: string) => e !== installCmdId);
  }
  if (template.events?.postStart) {
    template.events.postStart = template.events.postStart.filter(
      (e: string) => e !== symlinkCmdId && e !== cleanupCmdId,
    );
  }

  // Ensure injected-tools volume exists
  if (!template.components.some(c => c.name === 'injected-tools')) {
    template.components.push({
      name: 'injected-tools',
      attributes: { [ADMIN_MANAGEABLE_ATTRIBUTE]: true },
      volume: { size: '512Mi' },
    } as unknown as DevWorkspaceComponent);
  }

  // Add injector component (init container)
  if (tool.pattern === 'init') {
    template.components.push({
      name: compName,
      attributes: { [ADMIN_MANAGEABLE_ATTRIBUTE]: true },
      container: {
        image: tool.injectorImage,
        command: ['/bin/sh'],
        args: [
          '-c',
          `rm -f /injected-tools/bin/${tool.binary} /injected-tools/bin/${tool.binary}-bin 2>/dev/null; mkdir -p /injected-tools/bin && cp /usr/local/bin/${tool.binary} /injected-tools/bin/${tool.binary} && { test -f /usr/local/bin/${tool.binary}-bin && cp /usr/local/bin/${tool.binary}-bin /injected-tools/bin/${tool.binary}-bin || true; }`,
        ],
        memoryLimit: '1024Mi',
        mountSources: false,
        volumeMounts: [{ name: 'injected-tools', path: '/injected-tools' }],
      },
    } as unknown as DevWorkspaceComponent);
  } else {
    template.components.push({
      name: compName,
      attributes: { [ADMIN_MANAGEABLE_ATTRIBUTE]: true },
      container: {
        image: tool.injectorImage,
        command: ['/bin/sh'],
        args: [
          '-c',
          `rm -rf /injected-tools/${slug} 2>/dev/null; cp -a /opt/${slug}/. /injected-tools/${slug}/`,
        ],
        memoryLimit: '1024Mi',
        mountSources: false,
        volumeMounts: [{ name: 'injected-tools', path: '/injected-tools' }],
      },
    } as unknown as DevWorkspaceComponent);
  }

  // preStart: apply command runs the init container
  template.commands.push({
    id: installCmdId,
    apply: { component: compName },
  } as unknown as DevWorkspaceCommand);

  // postStart: exec command creates symlink and updates PATH
  const editorName = findEditorComponentName(
    template.components as Array<{ name?: string; container?: object; volume?: object }>,
  );

  // Ensure the editor/tooling container mounts the injected-tools volume and has PATH set
  if (editorName) {
    const editorComp = template.components.find(c => c.name === editorName) as
      | {
          name: string;
          attributes?: Record<string, unknown>;
          container?: {
            volumeMounts?: Array<{ name: string; path: string }>;
            env?: Array<{ name: string; value: string }>;
          };
        }
      | undefined;
    if (editorComp?.container) {
      editorComp.container.volumeMounts = editorComp.container.volumeMounts ?? [];
      if (!editorComp.container.volumeMounts.some(vm => vm.name === 'injected-tools')) {
        editorComp.container.volumeMounts.push({ name: 'injected-tools', path: '/injected-tools' });
      }

      // Only prepend to a PATH the devfile already declares — never synthesise one.
      // A container `env` PATH replaces the image's `ENV PATH` instead of extending it
      // (and `$(PATH)` does not expand against the image), so synthesising one drops
      // everything the image contributed: go, cargo, gcloud and friends on UDI.
      // Without a declared PATH the postStart command handles it additively instead.
      const pathEntry = editorComp.container.env?.find(e => e.name === 'PATH');
      if (pathEntry) {
        const alreadyPrefixed = pathEntry.value.includes('/injected-tools/bin');
        // Mark it as the author's before we touch it. A devfile PATH of the bare default
        // becomes byte-identical to the value old dashboards generated, so the marker is
        // the only way removeGeneratedPathEnv can tell them apart.
        // On an existing workspace only unprefixed values are marked: one that already
        // carries the prefix is either ours (and must stay migratable) or was marked when
        // the first tool was added. On a fresh devfile there is no such ambiguity — nothing
        // has generated a PATH yet, so whatever is declared is the author's either way.
        if (!alreadyPrefixed || options?.freshDevfile === true) {
          editorComp.attributes = {
            ...editorComp.attributes,
            [DEVFILE_AUTHORED_PATH_ATTRIBUTE]: true,
          };
        }
        if (!alreadyPrefixed) {
          pathEntry.value = `/injected-tools/bin:${pathEntry.value}`;
        }
      }
    }
  }

  if (editorName) {
    template.commands.push({
      id: symlinkCmdId,
      exec: {
        component: editorName,
        commandLine: buildPostStartCommandLine(tool),
        workingDir: '${CHE_PROJECTS_ROOT}',
        label: `Set up ${tool.name}`,
      },
    } as unknown as DevWorkspaceCommand);
  }

  // Events
  if (!template.events) {
    template.events = {};
  }

  template.events.preStart = template.events.preStart ?? [];
  if (!template.events.preStart.includes(installCmdId)) {
    template.events.preStart.push(installCmdId);
  }

  if (editorName) {
    template.events.postStart = template.events.postStart ?? [];
    if (!template.events.postStart.includes(symlinkCmdId)) {
      template.events.postStart.push(symlinkCmdId);
    }
  }

  return cloned;
}

/**
 * Returns a cloned DevWorkspace spec with the given AI tool fully removed.
 *
 * Accepts either a Workspace adapter or a raw DevWorkspace object.
 */
export function removeAiToolFromWorkspace(
  workspaceOrDevWorkspace: Workspace | devfileApi.DevWorkspace,
  toolId: string,
  allTools: api.AiToolDefinition[],
): devfileApi.DevWorkspace {
  const tool = allTools.find(t => t.providerId === toolId);
  const slug = tool ? getToolSlug(tool) : toolId;
  const raw =
    'ref' in workspaceOrDevWorkspace ? workspaceOrDevWorkspace.ref : workspaceOrDevWorkspace;
  const cloned: devfileApi.DevWorkspace = JSON.parse(JSON.stringify(raw));
  const template = cloned.spec.template;
  const compName = `${slug}-injector`;
  const {
    install: installCmdId,
    symlink: symlinkCmdId,
    run: runCmdId,
    cleanup: cleanupCmdId,
  } = toolCommandIds(slug);

  if (template.components) {
    template.components = template.components.filter(c => c.name !== compName);
  }

  if (template.commands) {
    template.commands = template.commands.filter(
      (c: { id?: string }) =>
        c.id !== installCmdId &&
        c.id !== symlinkCmdId &&
        c.id !== runCmdId &&
        c.id !== cleanupCmdId,
    );
  }

  if (template.events?.preStart) {
    template.events.preStart = template.events.preStart.filter((e: string) => e !== installCmdId);
  }

  if (template.events?.postStart) {
    template.events.postStart = template.events.postStart.filter(
      (e: string) => e !== symlinkCmdId && e !== cleanupCmdId,
    );
  }

  // Add a postStart cleanup command to remove stale binaries from the shared volume.
  // The cleanup command survives one cold start so it can execute during postStart.
  // sanitizeStaleAiTools tracks this via the PENDING_CLEANUP_ANNOTATION: on the first
  // cold start the annotation is present so the command is kept; after execution,
  // the next start removes both the command and the annotation.
  if (tool) {
    const editorName = findEditorComponentName(
      (template.components ?? []) as Array<{
        name?: string;
        container?: object;
        volume?: object;
      }>,
    );
    if (editorName) {
      const cleanupLine = buildCleanupCommandLine(tool);
      template.commands = template.commands ?? [];
      template.commands.push({
        id: cleanupCmdId,
        exec: {
          component: editorName,
          commandLine: cleanupLine,
          workingDir: '${CHE_PROJECTS_ROOT}',
          label: `Clean up ${tool.name}`,
        },
      } as unknown as DevWorkspaceCommand);

      template.events = template.events ?? {};
      template.events.postStart = template.events.postStart ?? [];
      template.events.postStart.push(cleanupCmdId);

      // Mark this slug as pending cleanup so sanitizeStaleAiTools
      // keeps the cleanup command alive for one start cycle.
      cloned.metadata = cloned.metadata ?? {};
      cloned.metadata.annotations = cloned.metadata.annotations ?? {};
      const existing = cloned.metadata.annotations[PENDING_CLEANUP_ANNOTATION] ?? '';
      const slugs = existing ? existing.split(',').filter(Boolean) : [];
      if (!slugs.includes(slug)) {
        slugs.push(slug);
      }
      cloned.metadata.annotations[PENDING_CLEANUP_ANNOTATION] = slugs.join(',');
    }
  }

  return cloned;
}

/**
 * Checks whether a component is an admin-manageable injector component.
 */
function isAdminManageable(comp: { attributes?: Record<string, unknown> }): boolean {
  return comp.attributes?.[ADMIN_MANAGEABLE_ATTRIBUTE] === true;
}

/**
 * Returns true if the component's container image matches any known tool (tag-agnostic).
 */
function isRecognizedToolImage(
  comp: { container?: { image?: string } },
  allTools: api.AiToolDefinition[],
): boolean {
  const image = comp.container?.image ?? '';
  if (image === '') {
    return false;
  }
  return allTools.some(t => stripImageTag(t.injectorImage) === stripImageTag(image));
}

/**
 * Infers the install pattern a workspace was actually created with, from the persisted
 * injector args rather than from today's registry.
 *
 * The two generators are easy to tell apart: `init` copies a single binary out of
 * `/usr/local/bin`, `bundle` copies a whole tree out of `/opt/<slug>`. Anything else —
 * a hand-edited or much older injector — returns undefined, and callers then leave the
 * component alone rather than act on a guess.
 */
function getPersistedInstallPattern(comp: {
  container?: { args?: string[] };
}): api.AiToolDefinition['pattern'] | undefined {
  const args = comp.container?.args?.join(' ') ?? '';
  if (args.includes('cp -a /opt/')) {
    return 'bundle';
  }
  if (args.includes('cp /usr/local/bin/')) {
    return 'init';
  }
  return undefined;
}

/**
 * True when some injector image matches more than one registry entry.
 *
 * The registry ships OpenCode twice behind one image (init vs bundle), normally split by
 * architecture but served together when arch detection fails. `refreshAiToolCommands` will
 * not guess which one a workspace uses, so its command keeps the old form and never gains
 * the `~/.local/bin` link. Stripping the generated PATH in that state would leave the tool
 * unresolvable outside an interactive shell, so the caller holds the PATH migration back
 * until the command can be refreshed.
 */
export function hasAmbiguousInjector(
  devWorkspace: devfileApi.DevWorkspace,
  allTools: api.AiToolDefinition[],
): boolean {
  const components = (devWorkspace.spec.template.components ?? []) as Array<{
    attributes?: Record<string, unknown>;
    container?: { image?: string };
  }>;

  return components.some(
    comp =>
      isAdminManageable(comp) &&
      comp.container?.image !== undefined &&
      allTools.filter(t => t.injectorImage === comp.container!.image).length > 1,
  );
}

/**
 * Rewrites persisted postStart commands that no longer match what we generate today.
 *
 * `updateOutdatedAiTools` only reacts to an image change, so a workspace on a current
 * image keeps whatever command line it was created with — which is how a pre-fix
 * workspace keeps re-creating `/injected-tools/bin/node` on every start.
 *
 * Touches only `symlink-<slug>` commands belonging to a recognized, unambiguously matched
 * injector. Custom injector images and unrelated commands are left alone.
 *
 * Returns null if everything is already current.
 */
export function refreshAiToolCommands(
  devWorkspace: devfileApi.DevWorkspace,
  allTools: api.AiToolDefinition[],
): AiToolSpecChange | null {
  const template = devWorkspace.spec.template;
  const components = (template.components ?? []) as Array<{
    name?: string;
    attributes?: Record<string, unknown>;
    container?: { image?: string; args?: string[] };
  }>;
  const commands = (template.commands ?? []) as Array<{
    id?: string;
    exec?: { commandLine?: string };
  }>;

  // slug -> expected command line, for every injector whose image matches a tool exactly.
  const expected = new Map<string, string>();
  for (const comp of components) {
    if (!isAdminManageable(comp) || !comp.container?.image) {
      continue;
    }
    const matches = allTools.filter(t => t.injectorImage === comp.container!.image);
    if (matches.length !== 1) {
      // No match: unrecognized or outdated, which sanitizeStaleAiTools and
      // updateOutdatedAiTools own. Several: the registry ships OpenCode twice behind one
      // image (init vs bundle), normally split by arch but served together when arch
      // detection fails. Both claim the same slug, so rewriting could pick the wrong
      // pattern. Leave it alone rather than guess.
      continue;
    }

    // The command and the installer have to describe the same pattern. If the registry now
    // serves `bundle` for an image a workspace installed with `init`, rewriting the command
    // alone would point it at a bundle tree the persisted init container never copies.
    // Leave it to updateOutdatedAiTools, which replaces both together.
    const persistedPattern = getPersistedInstallPattern(comp);
    if (persistedPattern !== undefined && persistedPattern !== matches[0].pattern) {
      continue;
    }

    expected.set(getToolSlug(matches[0]), buildPostStartCommandLine(matches[0]));
  }

  if (expected.size === 0) {
    return null;
  }

  // Index into template.commands -> the command line it should carry.
  const outdated: Array<{ index: number; id: string; was: string; commandLine: string }> = [];
  commands.forEach((cmd, index) => {
    const slug = cmd.id?.match(/^symlink-(.+)$/)?.[1];
    if (slug === undefined || cmd.exec?.commandLine === undefined) {
      return;
    }

    const want = expected.get(slug);
    if (want !== undefined && want !== cmd.exec.commandLine) {
      outdated.push({ index, id: cmd.id!, was: cmd.exec.commandLine, commandLine: want });
    }
  });

  if (outdated.length === 0) {
    return null;
  }

  const cloned: devfileApi.DevWorkspace = JSON.parse(JSON.stringify(devWorkspace));
  const clonedCommands = (cloned.spec.template.commands ?? []) as Array<{
    exec?: { commandLine?: string };
  }>;
  for (const { index, commandLine } of outdated) {
    clonedCommands[index].exec!.commandLine = commandLine;
  }

  const ops: api.IPatch[] = outdated.flatMap(({ index, id, was, commandLine }) => [
    // Pin both identity and content. The id catches a command that moved index; `was`
    // catches one that was edited after we read it, which the id alone would not. Either
    // way the patch fails and the migration retries on the next start.
    { op: 'test', path: `/spec/template/commands/${index}/id`, value: id },
    { op: 'test', path: `/spec/template/commands/${index}/exec/commandLine`, value: was },
    {
      op: 'replace',
      path: `/spec/template/commands/${index}/exec/commandLine`,
      value: commandLine,
    },
  ]);

  return { workspace: cloned, ops };
}

/**
 * Drops the container PATH that older dashboards synthesised for AI tool containers.
 *
 * It replaced the image's `ENV PATH` instead of extending it, so `go`, `cargo`, `gcloud` and
 * friends stopped resolving on UDI. We no longer write it, but it is persisted in every
 * workspace that already has an AI tool, so it has to come off on start.
 *
 * Removes only an exact match of the generated value, only on a container mounting the
 * injected-tools volume, and never on one marked `DEVFILE_AUTHORED_PATH_ATTRIBUTE`.
 * Workspaces that predate the marker carry none, so an authored PATH that happens to be
 * byte-identical still looks generated — unavoidable, and the generated case is the one
 * that needs fixing.
 *
 * Returns null if there is nothing to migrate.
 */
export function removeGeneratedPathEnv(
  devWorkspace: devfileApi.DevWorkspace,
): AiToolSpecChange | null {
  type ContainerComponent = {
    name?: string;
    attributes?: Record<string, unknown>;
    container?: {
      volumeMounts?: Array<{ name: string; path: string }>;
      env?: Array<{ name: string; value: string }>;
    };
  };

  const components = (devWorkspace.spec.template.components ?? []) as ContainerComponent[];

  // Index of the component, and of the PATH entry within its env list.
  const stale: Array<{ index: number; name: string; envIndex: number }> = [];
  components.forEach((comp, index) => {
    if (comp.attributes?.[DEVFILE_AUTHORED_PATH_ATTRIBUTE] === true) {
      // The devfile declared this PATH; we only prepended to it.
      return;
    }

    const container = comp.container;
    if (!container?.volumeMounts?.some(vm => vm.name === 'injected-tools')) {
      return;
    }

    const envIndex =
      container.env?.findIndex(e => e.name === 'PATH' && e.value === LEGACY_GENERATED_PATH_VALUE) ??
      -1;
    if (envIndex !== -1 && comp.name !== undefined) {
      stale.push({ index, name: comp.name, envIndex });
    }
  });

  if (stale.length === 0) {
    return null;
  }

  const cloned: devfileApi.DevWorkspace = JSON.parse(JSON.stringify(devWorkspace));
  const clonedComponents = (cloned.spec.template.components ?? []) as ContainerComponent[];
  for (const { index, envIndex } of stale) {
    clonedComponents[index].container!.env!.splice(envIndex, 1);
  }

  const ops: api.IPatch[] = stale.flatMap(({ index, name, envIndex }) => {
    const env = `/spec/template/components/${index}/container/env`;
    return [
      // Pin the component and the exact entry being dropped, then drop only that entry.
      // Rewriting the whole env list would silently discard any var added between the
      // read and the patch.
      { op: 'test', path: `/spec/template/components/${index}/name`, value: name },
      { op: 'test', path: `${env}/${envIndex}/name`, value: 'PATH' },
      { op: 'test', path: `${env}/${envIndex}/value`, value: LEGACY_GENERATED_PATH_VALUE },
      { op: 'remove', path: `${env}/${envIndex}` },
    ];
  });

  return { workspace: cloned, ops };
}

/**
 * Removes all admin-manageable AI tool components whose injector image is
 * no longer recognized (not in `allTools`), along with their commands and events.
 * Also removes orphaned tool commands (install/symlink/run/cleanup) whose
 * corresponding `*-injector` component no longer exists in the spec.
 * Cleanup commands run in the background on postStart, so by the next
 * workspace start they have already executed and can be safely removed.
 *
 * This prevents stale or outdated injector containers from breaking workspace starts.
 * Volume components with the admin-manageable attribute are preserved if at least one
 * recognized tool still exists; otherwise they are removed too.
 *
 * Returns null if no changes were made, or the patched DevWorkspace if stale tools were removed.
 */
export function sanitizeStaleAiTools(
  devWorkspace: devfileApi.DevWorkspace,
  allTools: api.AiToolDefinition[],
): devfileApi.DevWorkspace | null {
  const template = devWorkspace.spec.template;
  const components = (template.components ?? []) as Array<{
    name?: string;
    attributes?: Record<string, unknown>;
    container?: { image?: string };
    volume?: object;
  }>;

  // Find admin-manageable injector components (with containers) whose image is unrecognized
  const staleComponents = components.filter(
    c => isAdminManageable(c) && c.container && !isRecognizedToolImage(c, allTools),
  );

  // Collect slugs of all injector components that will remain after stale removal
  const staleNames = new Set(staleComponents.map(c => c.name).filter(Boolean));
  const remainingInjectorSlugs = new Set(
    components
      .filter(c => c.name?.endsWith('-injector') && !staleNames.has(c.name))
      .map(c => c.name!.replace(/-injector$/, '')),
  );

  // Slugs derived from all registered AI tools. Only commands whose slug appears here
  // are candidates for orphan removal — this prevents user devfile commands like
  // 'install-chectl' or 'run-claude-yolo' from being mistaken for orphaned AI tool commands.
  const registeredToolSlugs = new Set(allTools.map(getToolSlug));

  // Find orphaned tool commands whose injector component no longer exists.
  const commands = (template.commands ?? []) as Array<{ id?: string }>;
  const toolCmdPattern = /^(install|symlink|run)-(.+)$/;
  const cleanupCmdPattern = /^cleanup-(.+)$/;
  const orphanedCommandIds = new Set<string>();
  for (const cmd of commands) {
    if (!cmd.id) {
      continue;
    }
    const match = cmd.id.match(toolCmdPattern);
    if (match && registeredToolSlugs.has(match[2]) && !remainingInjectorSlugs.has(match[2])) {
      orphanedCommandIds.add(cmd.id);
    }
  }

  // Handle cleanup commands separately using the pending-cleanup annotation.
  // When a tool is removed, the cleanup command is added along with an annotation
  // marking the slug as "pending". On the first cold start, the annotation is
  // present so the cleanup command is kept (it needs to execute). The annotation
  // is cleared for that slug so that on the next start the cleanup command is
  // removed as a completed orphan.
  const pendingAnnotation = devWorkspace.metadata?.annotations?.[PENDING_CLEANUP_ANNOTATION] ?? '';
  const pendingSlugs = new Set(pendingAnnotation.split(',').filter(Boolean));
  const cleanupSlugsToRemove: string[] = [];
  const cleanupSlugsToKeep: string[] = [];

  for (const cmd of commands) {
    if (!cmd.id) {
      continue;
    }
    const match = cmd.id.match(cleanupCmdPattern);
    if (match && registeredToolSlugs.has(match[1]) && !remainingInjectorSlugs.has(match[1])) {
      const slug = match[1];
      if (pendingSlugs.has(slug)) {
        // Cleanup has not yet executed — keep the command, clear the annotation
        cleanupSlugsToKeep.push(slug);
      } else {
        // Cleanup already executed (or was never pending) — remove the command
        orphanedCommandIds.add(cmd.id);
        cleanupSlugsToRemove.push(slug);
      }
    }
  }

  const hasCleanupChanges = cleanupSlugsToKeep.length > 0 || cleanupSlugsToRemove.length > 0;

  if (staleComponents.length === 0 && orphanedCommandIds.size === 0 && !hasCleanupChanges) {
    return null;
  }

  const cloned: devfileApi.DevWorkspace = JSON.parse(JSON.stringify(devWorkspace));
  const clonedTemplate = cloned.spec.template;
  clonedTemplate.components = clonedTemplate.components ?? [];
  clonedTemplate.commands = clonedTemplate.commands ?? [];

  // Remove stale injector components
  clonedTemplate.components = (
    clonedTemplate.components as unknown as Array<{
      name?: string;
      attributes?: Record<string, unknown>;
      container?: { image?: string };
      volume?: object;
    }>
  ).filter(c => !staleNames.has(c.name)) as unknown as DevWorkspaceComponent[];

  // Collect command IDs to remove: stale component commands + orphaned commands
  const staleCommandIds = new Set<string>(orphanedCommandIds);
  for (const cmd of clonedTemplate.commands as Array<{
    id?: string;
    apply?: { component?: string };
  }>) {
    if (cmd.apply && cmd.id && staleNames.has(cmd.apply.component)) {
      staleCommandIds.add(cmd.id);
    }
  }

  for (const staleName of staleNames) {
    if (staleName && staleName.endsWith('-injector')) {
      const slug = staleName.replace(/-injector$/, '');
      const cmdIds = toolCommandIds(slug);
      staleCommandIds.add(cmdIds.install);
      staleCommandIds.add(cmdIds.symlink);
      staleCommandIds.add(cmdIds.run);
      staleCommandIds.add(cmdIds.cleanup);
    }
  }

  // Remove stale commands
  clonedTemplate.commands = (clonedTemplate.commands as unknown as Array<{ id?: string }>).filter(
    c => !staleCommandIds.has(c.id ?? ''),
  ) as unknown as DevWorkspaceCommand[];

  // Clean up events
  if (clonedTemplate.events?.preStart) {
    clonedTemplate.events.preStart = clonedTemplate.events.preStart.filter(
      (e: string) => !staleCommandIds.has(e),
    );
  }
  if (clonedTemplate.events?.postStart) {
    clonedTemplate.events.postStart = clonedTemplate.events.postStart.filter(
      (e: string) => !staleCommandIds.has(e),
    );
  }

  // Update the pending-cleanup annotation: remove slugs whose cleanup command
  // was kept (they will execute this start cycle) so next start removes them.
  if (cleanupSlugsToKeep.length > 0 || cleanupSlugsToRemove.length > 0) {
    cloned.metadata = cloned.metadata ?? {};
    cloned.metadata.annotations = cloned.metadata.annotations ?? {};
    const updatedSlugs = [...pendingSlugs].filter(
      s => !cleanupSlugsToKeep.includes(s) && !cleanupSlugsToRemove.includes(s),
    );
    if (updatedSlugs.length > 0) {
      cloned.metadata.annotations[PENDING_CLEANUP_ANNOTATION] = updatedSlugs.join(',');
    } else {
      delete cloned.metadata.annotations[PENDING_CLEANUP_ANNOTATION];
    }
  }

  // Remove admin-manageable volume if no recognized injectors remain
  const hasRecognizedInjectors = (
    clonedTemplate.components as Array<{
      attributes?: Record<string, unknown>;
      container?: { image?: string };
    }>
  ).some(c => isAdminManageable(c) && c.container);

  if (!hasRecognizedInjectors) {
    clonedTemplate.components = (
      clonedTemplate.components as unknown as Array<{
        name?: string;
        attributes?: Record<string, unknown>;
        volume?: object;
      }>
    ).filter(c => !(isAdminManageable(c) && c.volume)) as unknown as DevWorkspaceComponent[];

    // Remove injected-tools volume mounts and PATH env vars from editor containers
    for (const comp of clonedTemplate.components as unknown as Array<{
      name?: string;
      attributes?: Record<string, unknown>;
      container?: {
        volumeMounts?: Array<{ name: string; path: string }>;
        env?: Array<{ name: string; value: string }>;
      };
    }>) {
      if (!comp.container) {
        continue;
      }
      if (comp.container.volumeMounts) {
        comp.container.volumeMounts = comp.container.volumeMounts.filter(
          vm => vm.name !== 'injected-tools',
        );
      }
      const authoredPath = comp.attributes?.[DEVFILE_AUTHORED_PATH_ATTRIBUTE] === true;
      if (comp.container.env) {
        const pathEntry = comp.container.env.find(e => e.name === 'PATH');
        if (pathEntry?.value.includes('/injected-tools/bin:')) {
          pathEntry.value = pathEntry.value.replace('/injected-tools/bin:', '');
          // What is left being the bare default means the dashboard synthesised the whole
          // value, so drop it and let the image PATH apply again. A PATH the devfile declared
          // is kept even when it happens to equal that same default.
          if (pathEntry.value === DEFAULT_PATH_WITHOUT_INJECTED_TOOLS && !authoredPath) {
            comp.container.env = comp.container.env.filter(e => e.name !== 'PATH');
          }
        }
      }
      // The dashboard no longer manages this container's PATH.
      if (authoredPath) {
        delete comp.attributes![DEVFILE_AUTHORED_PATH_ATTRIBUTE];
      }
    }
  }

  return cloned;
}

/**
 * Updates admin-manageable AI tool components whose injector image is recognized
 * (same image name without tag) but outdated (different tag from the registry), or whose
 * persisted install pattern no longer matches what the registry serves for that image.
 *
 * For each outdated component the tool is removed and re-added using the
 * current registry definition, which updates the injector image, commands,
 * and lifecycle hooks to the latest version.
 *
 * When multiple tools share the same providerId the best match is selected
 * by tag priority: "next" > "latest" > highest semver > first in list.
 *
 * Returns null if no updates were needed, or the patched DevWorkspace.
 */
export function updateOutdatedAiTools(
  devWorkspace: devfileApi.DevWorkspace,
  allTools: api.AiToolDefinition[],
): devfileApi.DevWorkspace | null {
  const components = (devWorkspace.spec.template.components ?? []) as Array<{
    name?: string;
    attributes?: Record<string, unknown>;
    container?: { image?: string; args?: string[] };
  }>;

  // Collect providerIds of outdated injectors
  const outdatedProviderIds: string[] = [];

  for (const comp of components) {
    if (!isAdminManageable(comp) || !comp.container?.image) {
      continue;
    }
    const image = comp.container.image;
    const imageBase = stripImageTag(image);

    // Find tools whose base image matches (recognized) but full image differs (outdated)
    const matchingTools = allTools.filter(t => stripImageTag(t.injectorImage) === imageBase);
    if (matchingTools.length === 0) {
      // Not recognized — handled by sanitizeStaleAiTools
      continue;
    }

    // Up-to-date means the same full image *and* the same install pattern. An image can
    // switch from `init` to `bundle` between releases, and then the persisted init
    // container no longer lays down what the postStart command expects to link — so the
    // pair has to be regenerated even though the image string did not move.
    const persistedPattern = getPersistedInstallPattern(comp);
    if (
      matchingTools.some(
        t =>
          t.injectorImage === image &&
          (persistedPattern === undefined || t.pattern === persistedPattern),
      )
    ) {
      continue;
    }

    // Component is outdated — pick the best replacement by providerId
    const providerId = matchingTools[0].providerId;
    if (!outdatedProviderIds.includes(providerId)) {
      outdatedProviderIds.push(providerId);
    }
  }

  if (outdatedProviderIds.length === 0) {
    return null;
  }

  let result: devfileApi.DevWorkspace = JSON.parse(JSON.stringify(devWorkspace));

  for (const providerId of outdatedProviderIds) {
    // Select the best tool for this provider
    const candidateTools = allTools.filter(t => t.providerId === providerId);
    const bestTool = selectBestTool(candidateTools);

    // Remove old, add new — pass a filtered tools list so addAiToolToWorkspace
    // picks the best version (find() returns the first match by providerId).
    const toolsWithBest = [bestTool, ...allTools.filter(t => t.providerId !== providerId)];
    result = removeAiToolFromWorkspace(result, providerId, allTools);
    result = addAiToolToWorkspace(result, bestTool.providerId, toolsWithBest);
  }

  return result;
}

/**
 * Groups tools by providerId with deterministic alphabetical ordering.
 *
 * Tools are sorted by name before grouping so the gallery and the selector
 * modal always show providers in the same order. Each group is guaranteed
 * non-empty by the grouping logic.
 */
export function groupToolsByProvider(
  tools: api.AiToolDefinition[],
): [api.AiToolDefinition, ...api.AiToolDefinition[]][] {
  const sorted = [...tools].sort((a, b) => a.name.localeCompare(b.name));
  const map = new Map<string, [api.AiToolDefinition, ...api.AiToolDefinition[]]>();
  for (const tool of sorted) {
    const existing = map.get(tool.providerId);
    if (existing) {
      existing.push(tool);
    } else {
      map.set(tool.providerId, [tool]);
    }
  }
  return Array.from(map.values());
}

/**
 * Selects the best tool from a list of candidates sharing the same providerId.
 * Priority: "next" > "latest" > highest semver > first in list.
 */
function selectBestTool(candidates: api.AiToolDefinition[]): api.AiToolDefinition {
  if (candidates.length === 1) {
    return candidates[0];
  }

  const priority: Record<string, number> = { next: 3, latest: 2 };

  let best = candidates[0];
  let bestScore = tagScore(best.tag, priority);

  for (let i = 1; i < candidates.length; i++) {
    const score = tagScore(candidates[i].tag, priority);
    if (score > bestScore) {
      best = candidates[i];
      bestScore = score;
    }
  }

  return best;
}

/**
 * Returns a numeric score for a tag to enable comparison.
 * Named tags ("next", "latest") get fixed high scores.
 * Semver-like tags get a score derived from their numeric components.
 */
function tagScore(tag: string, priority: Record<string, number>): number {
  if (priority[tag] !== undefined) {
    // Named tags always rank above any semver version
    return 1_000_000 + priority[tag];
  }
  // Try to parse as semver (e.g. "3.21", "2.55", "1.0.0")
  const parts = tag.split('.').map(Number);
  if (parts.length > 0 && parts.every(p => !isNaN(p))) {
    // Weight: major * 10000 + minor * 100 + patch
    return (parts[0] ?? 0) * 10000 + (parts[1] ?? 0) * 100 + (parts[2] ?? 0);
  }
  return 0;
}
