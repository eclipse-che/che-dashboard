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

import { Architecture } from '@eclipse-che/common';
import { dump, load } from 'js-yaml';

import devfileApi from '@/services/devfileApi';
import {
  DEVWORKSPACE_CHE_EDITOR,
  DEVWORKSPACE_CHE_EDITOR_NAME,
} from '@/services/devfileApi/devWorkspace/metadata';
import { che } from '@/services/models';
import { Workspace } from '@/services/workspace-adapter';

const sortOrder: Array<keyof devfileApi.Devfile> = [
  'schemaVersion',
  'metadata',
  'attributes',
  'projects',
  'components',
  'commands',
];

const lineWidth = 9999;

function sortKeys(
  key1: keyof (devfileApi.Devfile | devfileApi.DevWorkspace),
  key2: keyof (devfileApi.Devfile | devfileApi.DevWorkspace),
): -1 | 0 | 1 {
  const index1 = sortOrder.indexOf(key1);
  const index2 = sortOrder.indexOf(key2);
  if (index1 === -1 && index2 === -1) {
    return 0;
  }
  if (index1 === -1) {
    return 1;
  }
  if (index2 === -1) {
    return -1;
  }
  if (index1 < index2) {
    return -1;
  }
  if (index1 > index2) {
    return 1;
  }
  return 0;
}

/**
 * Provides a devfile stringify function.
 */
export default function stringify(obj: devfileApi.Devfile | devfileApi.DevWorkspace): string {
  if (!obj) {
    return '';
  }
  return dump(obj, { lineWidth, sortKeys });
}

export type EditorGroup = {
  key: string;
  displayName: string;
  icon: string;
  iconMediatype: string;
  versions: che.Plugin[];
};

const VERSION_PRIORITY: ReadonlyArray<string> = ['insiders', 'next', 'latest'];
export const DEPRECATED_TAG = 'Deprecated';
const GROUP_PRIORITY = 'che-code';

/**
 * Keeps the editors a user is allowed to pick: supported on the current architecture, not
 * deprecated, and not listed in `hideById` (the `CHE_HIDE_EDITORS_BY_ID` list).
 *
 * An unknown architecture skips the architecture check, so the administrator-defined rules
 * still apply when the cluster configuration is unavailable.
 */
export function filterEditors(
  editors: che.Plugin[],
  currentArchitecture: Architecture | undefined,
  editorsVisibilityConfig: { showDeprecated: boolean; hideById: string[] } | undefined,
): che.Plugin[] {
  return editors.filter(editor => {
    if (currentArchitecture && !editor.arch?.includes(currentArchitecture)) {
      return false;
    }

    if (!editorsVisibilityConfig?.showDeprecated && editor.tags?.includes(DEPRECATED_TAG)) {
      return false;
    }

    return !editorsVisibilityConfig?.hideById?.includes(editor.id);
  });
}

/**
 * Tells whether the registry knows the editor but the visibility rules keep it out of the
 * offered list. False for an editor the registry does not know at all - that is a custom one.
 */
export function isEditorFilteredOut(
  editorId: string | undefined,
  editors: che.Plugin[],
  currentArchitecture: Architecture | undefined,
  editorsVisibilityConfig: { showDeprecated: boolean; hideById: string[] } | undefined,
): boolean {
  if (editorId === undefined) {
    return false;
  }
  const editor = editors.find(e => e.id === editorId);
  if (editor === undefined) {
    return false;
  }

  return filterEditors([editor], currentArchitecture, editorsVisibilityConfig).length === 0;
}

export function groupEditorsByName(editors: che.Plugin[]): EditorGroup[] {
  const sorted = [...editors].sort((a, b) => {
    if (a.name === b.name) {
      const aDeprecated = a.tags?.includes(DEPRECATED_TAG) ? 1 : 0;
      const bDeprecated = b.tags?.includes(DEPRECATED_TAG) ? 1 : 0;
      if (aDeprecated !== bDeprecated) {
        return aDeprecated - bDeprecated;
      }

      const aPriority = VERSION_PRIORITY.indexOf(a.version);
      const bPriority = VERSION_PRIORITY.indexOf(b.version);
      if (aPriority !== -1 && bPriority !== -1) {
        return aPriority - bPriority;
      }
      if (aPriority !== -1) return -1;
      if (bPriority !== -1) return 1;
    }
    return a.id.localeCompare(b.id);
  });

  const map = new Map<string, EditorGroup>();
  for (const editor of sorted) {
    const key = `${editor.publisher}/${editor.name}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        displayName: editor.displayName || editor.name,
        icon: editor.icon || '',
        iconMediatype: editor.iconMediatype || '',
        versions: [],
      });
    }
    map.get(key)!.versions.push(editor);
  }

  return Array.from(map.values()).sort((a, b) => {
    const aName = a.key.split('/').pop() ?? '';
    const bName = b.key.split('/').pop() ?? '';
    if (aName.startsWith(GROUP_PRIORITY) && !bName.startsWith(GROUP_PRIORITY)) {
      return -1;
    }
    if (bName.startsWith(GROUP_PRIORITY) && !aName.startsWith(GROUP_PRIORITY)) {
      return 1;
    }
    if (aName.startsWith(GROUP_PRIORITY) && bName.startsWith(GROUP_PRIORITY)) {
      if (aName === GROUP_PRIORITY) return -1;
      if (bName === GROUP_PRIORITY) return 1;
    }
    return a.displayName.localeCompare(b.displayName);
  });
}

export function getCurrentEditorId(workspace: Workspace): string | undefined {
  return workspace.ref.metadata?.annotations?.[DEVWORKSPACE_CHE_EDITOR];
}

/**
 * Reads the display name out of an editor devfile kept in the
 * 'che.eclipse.org/che-editor' annotation. A custom editor is stored as its
 * devfile rather than as an id, so without this the whole document would be
 * shown as the editor name.
 */
function getInlineEditorLabel(cheEditor: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = load(cheEditor);
  } catch (e) {
    return undefined;
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return undefined;
  }

  const metadata = (parsed as { metadata?: unknown }).metadata;
  if (typeof metadata !== 'object' || metadata === null) {
    return undefined;
  }

  const { displayName, name } = metadata as { displayName?: unknown; name?: unknown };
  if (typeof displayName === 'string' && displayName.length > 0) {
    return displayName;
  }
  return typeof name === 'string' && name.length > 0 ? name : undefined;
}

export function getCurrentEditorLabel(workspace: Workspace, editors: che.Plugin[]): string {
  // Check if this is a custom editor
  const customEditorName = workspace.ref.metadata?.annotations?.[DEVWORKSPACE_CHE_EDITOR_NAME];
  if (customEditorName) {
    return customEditorName;
  }

  const id = getCurrentEditorId(workspace);
  if (!id) {
    return 'Default';
  }
  const found = editors.find(e => e.id === id);
  if (found) {
    return found.displayName || found.name;
  }

  return getInlineEditorLabel(id) || id;
}
