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
 * The container-level PATH value older dashboards wrote into the editor component when a
 * devfile declared no PATH of its own.
 *
 * It is kept only to recognize and undo that value. A container `env` entry replaces the
 * image's `ENV PATH` instead of extending it, so this dropped every directory the image
 * contributed — on the universal developer image that is go, gopls, dlv, cargo, rustc and
 * gcloud. Nothing generates it any more; see `removeGeneratedPathEnv`.
 */
export const LEGACY_GENERATED_PATH_VALUE =
  '/injected-tools/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

/**
 * Marks a container whose PATH env var came from the devfile, with `/injected-tools/bin`
 * merely prepended to it.
 *
 * Needed because the two origins can produce byte-identical values: a devfile declaring the
 * bare default `/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin` becomes
 * `LEGACY_GENERATED_PATH_VALUE` once `/injected-tools/bin` is prepended. `removeGeneratedPathEnv`
 * skips any container carrying this attribute so it never deletes an authored PATH.
 */
export const DEVFILE_AUTHORED_PATH_ATTRIBUTE = 'che.eclipse.org/devfile-authored-path';

/** The same value with the injected-tools entry stripped — i.e. a bare default PATH. */
const DEFAULT_PATH_WITHOUT_INJECTED_TOOLS = LEGACY_GENERATED_PATH_VALUE.replace(
  '/injected-tools/bin:',
  '',
);

/**
 * A spec change together with the minimal JSON Patch that applies it.
 *
 * `workspace` is a clone, for chaining into the next pass. `ops` are index-based operations
 * computed against the workspace that was passed in, so they are only valid as long as no
 * other pass reorders commands or components in between — send them instead of a whole
 * `/spec/template` replace when this is the only change, so a concurrent edit to an
 * unrelated part of the template is not clobbered.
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
 * Builds the postStart command line that sets up PATH and (for bundle tools) a symlink.
 *
 * init pattern:   binary is already at /injected-tools/bin/<binary> — no symlink needed.
 * bundle pattern: binary is at /injected-tools/<toolId>/bin/<binary> — symlink into /injected-tools/bin/.
 */
function buildPostStartCommandLine(tool: api.AiToolDefinition): string {
  const { binary, pattern, setupCommand } = tool;
  const slug = getToolSlug(tool);

  const exportLine = 'export PATH="/injected-tools/bin:$PATH"';
  const pathSetup =
    `for rc in "$HOME/.bashrc" "$HOME/.profile"; do ` +
    `grep -q injected-tools "$rc" 2>/dev/null || echo '${exportLine}' >> "$rc" 2>/dev/null; ` +
    `done; true`;

  let mainCmd: string;
  if (pattern === 'init') {
    // Binary already at /injected-tools/bin/<binary>, just ensure PATH
    mainCmd = pathSetup;
  } else {
    // Symlink bundle binary into /injected-tools/bin/
    // Bundled dependencies (e.g. node) remain internal to the tool and must not be exposed in PATH
    const bundleDir = `/injected-tools/${slug}/bin`;
    const symlinkTarget = `${bundleDir}/${binary}`;
    // /injected-tools is a persistent volume, so a workspace created before this fix still
    // carries the old `node` symlink. Drop it on start, otherwise it keeps shadowing the
    // workspace runtime forever. Only symlinks are removed — never a real binary.
    const staleNodeCleanup = `{ test -L /injected-tools/bin/node && rm -f /injected-tools/bin/node; true; }`;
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
  if (pattern === 'bundle') {
    parts.push(`rm -rf /injected-tools/${slug}`);
    // Current builds never symlink bundled dependencies, but a workspace created before
    // that change still has `node` on the persistent volume. Removing the bundle dir would
    // otherwise leave it dangling in PATH. Guarded so the chain cannot fail.
    parts.push(`{ test -L /injected-tools/bin/node && rm -f /injected-tools/bin/node; true; }`);
  }
  // Run in background so it never blocks workspace startup
  return `nohup sh -c '${parts.join(' && ')}' >/dev/null 2>&1 &`;
}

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

      // Prepend /injected-tools/bin to PATH only when the devfile already declares PATH.
      //
      // A container-level PATH entry REPLACES the image's `ENV PATH` — Kubernetes does not
      // merge them, and `$(PATH)` expands only against env vars declared in the same container
      // spec, never against the image. So synthesising a PATH here would silently drop
      // everything the image put on it (on UDI: go, gopls, dlv, cargo, rustc, gcloud, ...).
      //
      // When no PATH is declared we leave the image value alone and rely on the postStart
      // command, which appends `export PATH="/injected-tools/bin:$PATH"` to the shell rc
      // files. That form is additive, and it is how the image itself exposes nvm's node.
      const pathEntry = editorComp.container.env?.find(e => e.name === 'PATH');
      if (pathEntry) {
        // Mark the PATH as the devfile author's. Prepending to a devfile PATH of
        // `/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin` yields exactly the
        // value older dashboards synthesised, so without this marker removeGeneratedPathEnv
        // could not tell an authored PATH from a generated one and would delete it.
        editorComp.attributes = {
          ...editorComp.attributes,
          [DEVFILE_AUTHORED_PATH_ATTRIBUTE]: true,
        };

        if (!pathEntry.value.includes('/injected-tools/bin')) {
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
 * Rewrites persisted postStart commands that no longer match what the current
 * dashboard generates for the same tool.
 *
 * `updateOutdatedAiTools` only reacts to an injector image change, so a workspace
 * whose image is still current keeps whatever command line was generated when the
 * tool was first added. That is how a workspace created before the bundled-node fix
 * keeps re-creating `/injected-tools/bin/node` on every start.
 *
 * Only `symlink-<slug>` commands whose slug belongs to a recognized, unambiguously-matching
 * injector are touched — commands from custom injector images, and any command that is not
 * named after a known tool, are left alone.
 *
 * Returns null if every command is already current.
 */
export function refreshAiToolCommands(
  devWorkspace: devfileApi.DevWorkspace,
  allTools: api.AiToolDefinition[],
): AiToolSpecChange | null {
  const template = devWorkspace.spec.template;
  const components = (template.components ?? []) as Array<{
    name?: string;
    attributes?: Record<string, unknown>;
    container?: { image?: string };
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
      // Zero matches: unrecognized or outdated — sanitizeStaleAiTools / updateOutdatedAiTools
      // own those. More than one: the registry can ship two tools behind the same image that
      // differ only by `pattern` (the OpenCode init/bundle pair, which the backend separates
      // by architecture but serves together when arch detection fails). getToolSlug is derived
      // from the image, so both would claim the same slug and we could rewrite the command to
      // a pattern this workspace does not use. Leave it alone rather than guess.
      continue;
    }
    expected.set(getToolSlug(matches[0]), buildPostStartCommandLine(matches[0]));
  }

  if (expected.size === 0) {
    return null;
  }

  // Index into template.commands -> the command line it should carry.
  const outdated: Array<{ index: number; commandLine: string }> = [];
  commands.forEach((cmd, index) => {
    const slug = cmd.id?.match(/^symlink-(.+)$/)?.[1];
    if (slug === undefined || cmd.exec?.commandLine === undefined) {
      return;
    }

    const want = expected.get(slug);
    if (want !== undefined && want !== cmd.exec.commandLine) {
      outdated.push({ index, commandLine: want });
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

  const ops: api.IPatch[] = outdated.map(({ index, commandLine }) => ({
    op: 'replace',
    path: `/spec/template/commands/${index}/exec/commandLine`,
    value: commandLine,
  }));

  return { workspace: cloned, ops };
}

/**
 * Drops the container-level PATH env var that older dashboards synthesised for AI tool
 * containers.
 *
 * That entry replaced the image's `ENV PATH` rather than extending it, so the workspace lost
 * every directory the image contributed — `go`, `gopls`, `dlv`, `cargo`, `rustc` and `gcloud`
 * all stopped resolving on the universal developer image. Current builds no longer create it,
 * but the value is persisted in the DevWorkspace spec of every workspace that already has an
 * AI tool, so it has to be removed on start.
 *
 * Only an exact match of the generated value is removed, and only on a container that mounts
 * the injected-tools volume — which in practice is the editor container plus the injectors,
 * and the injectors never carry a PATH.
 *
 * A devfile that declares the bare default `/usr/local/sbin:...:/bin` produces exactly the
 * generated value once `/injected-tools/bin` is prepended, so the value alone cannot prove
 * provenance. `addAiToolToWorkspace` therefore tags such containers with
 * `DEVFILE_AUTHORED_PATH_ATTRIBUTE` and this function skips them. Workspaces that were given
 * an AI tool before that tag existed carry no marker, so an authored PATH that happens to be
 * byte-identical to the generated one is still treated as generated — unavoidable for those,
 * and the generated case is the one that needs fixing.
 *
 * Returns null if there is nothing to migrate.
 */
export function removeGeneratedPathEnv(
  devWorkspace: devfileApi.DevWorkspace,
): AiToolSpecChange | null {
  type ContainerComponent = {
    attributes?: Record<string, unknown>;
    container?: {
      volumeMounts?: Array<{ name: string; path: string }>;
      env?: Array<{ name: string; value: string }>;
    };
  };

  const components = (devWorkspace.spec.template.components ?? []) as ContainerComponent[];

  // Index into template.components -> the env list it should keep.
  const stale: Array<{ index: number; env: Array<{ name: string; value: string }> }> = [];
  components.forEach((comp, index) => {
    if (comp.attributes?.[DEVFILE_AUTHORED_PATH_ATTRIBUTE] === true) {
      // The devfile declared this PATH; we only prepended to it.
      return;
    }

    const container = comp.container;
    if (!container?.volumeMounts?.some(vm => vm.name === 'injected-tools')) {
      return;
    }

    const isGenerated = container.env?.some(
      e => e.name === 'PATH' && e.value === LEGACY_GENERATED_PATH_VALUE,
    );
    if (isGenerated === true) {
      stale.push({ index, env: container.env!.filter(e => e.name !== 'PATH') });
    }
  });

  if (stale.length === 0) {
    return null;
  }

  const cloned: devfileApi.DevWorkspace = JSON.parse(JSON.stringify(devWorkspace));
  const clonedComponents = (cloned.spec.template.components ?? []) as ContainerComponent[];
  for (const { index } of stale) {
    const container = clonedComponents[index].container!;
    const env = container.env!.filter(e => e.name !== 'PATH');
    if (env.length > 0) {
      container.env = env;
    } else {
      delete container.env;
    }
  }

  const ops: api.IPatch[] = stale.map(({ index, env }) =>
    env.length > 0
      ? { op: 'replace', path: `/spec/template/components/${index}/container/env`, value: env }
      : { op: 'remove', path: `/spec/template/components/${index}/container/env` },
  );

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
 * (same image name without tag) but outdated (different tag from the registry).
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
    container?: { image?: string };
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

    // If any matching tool has the exact same full image, this component is up-to-date
    if (matchingTools.some(t => t.injectorImage === image)) {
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
