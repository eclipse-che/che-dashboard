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

import { che } from '@/services/models';

export const NAME_ATTR = 'name';
export const DEV_WORKSPACE_ATTR = 'devWorkspace';
export const EDITOR_ATTR = 'che-editor';
export const EDITOR_NAME_ATTR = 'che-editor-name';
export const AI_PROVIDER_ATTR = 'ai-provider';
export const ERROR_CODE_ATTR = 'error_code';
export const FACTORY_URL_ATTR = 'url';
export const POLICIES_CREATE_ATTR = 'policies.create';
export const STORAGE_TYPE_ATTR = 'storageType';
export const REMOTES_ATTR = 'remotes';
export const REVISION_ATTR = 'revision';
export const IMAGE_ATTR = 'image';
export const CPU_LIMIT_ATTR = 'cpuLimit';
export const MEMORY_LIMIT_ATTR = 'memoryLimit';
export const EDITOR_IMAGE_ATTR = 'editor-image';
export const USE_DEFAULT_DEVFILE = 'useDefaultDevfile';
export const DEBUG_WORKSPACE_START = 'debugWorkspaceStart';
export const EXISTING_WORKSPACE_NAME = 'existing';
export const REVISION = 'revision';

export const PROPAGATE_FACTORY_ATTRS = [
  'workspaceDeploymentAnnotations',
  'workspaceDeploymentLabels',
  DEV_WORKSPACE_ATTR,
  EDITOR_ATTR,
  EDITOR_NAME_ATTR,
  AI_PROVIDER_ATTR,
  FACTORY_URL_ATTR,
  POLICIES_CREATE_ATTR,
  STORAGE_TYPE_ATTR,
  REMOTES_ATTR,
  IMAGE_ATTR,
  CPU_LIMIT_ATTR,
  MEMORY_LIMIT_ATTR,
  EDITOR_IMAGE_ATTR,
  EXISTING_WORKSPACE_NAME,
  REVISION,
  NAME_ATTR,
];
export const OVERRIDE_ATTR_PREFIX = 'override.';
export const DEFAULT_POLICIES_CREATE = 'peruser';
export const FACTORY_ID_IGNORE_ATTRS = [EXISTING_WORKSPACE_NAME, POLICIES_CREATE_ATTR];

export type FactoryParams = {
  factoryId: string;
  factoryUrl: string;
  policiesCreate: PoliciesCreate;
  sourceUrl: string;
  useDevWorkspaceResources: boolean;
  overrides: Record<string, string> | undefined;
  errorCode: ErrorCode | undefined;
  storageType: che.WorkspaceStorageType | undefined;
  cheEditor: string | undefined;
  cheEditorName: string | undefined;
  editorImage: string | undefined;
  remotes: string | undefined;
  revision: string | undefined;
  image: string | undefined;
  cpuLimit: string | undefined;
  memoryLimit: string | undefined;
  useDefaultDevfile: boolean;
  debugWorkspaceStart: boolean;
  existing: string | undefined;
  name: string | undefined;
  aiProviders: string[];
};

export type PoliciesCreate = 'perclick' | 'peruser';

export type ErrorCode = 'invalid_request' | 'access_denied' | 'ssl_exception';

export function buildFactoryParams(searchParams: URLSearchParams): FactoryParams {
  return {
    cheEditor: getEditorId(searchParams),
    cheEditorName: getEditorName(searchParams),
    editorImage: getEditorImage(searchParams),
    errorCode: getErrorCode(searchParams),
    factoryId: buildFactoryId(searchParams),
    factoryUrl: getFactoryUrl(searchParams),
    overrides: buildOverrideParams(searchParams),
    policiesCreate: getPoliciesCreate(searchParams),
    sourceUrl: getSourceUrl(searchParams),
    storageType: getStorageType(searchParams),
    remotes: getRemotes(searchParams),
    revision: getRevision(searchParams),
    useDevWorkspaceResources: getDevworkspaceResourcesUrl(searchParams) !== undefined,
    image: getImage(searchParams),
    cpuLimit: getCpuLimit(searchParams),
    memoryLimit: getMemoryLimit(searchParams),
    useDefaultDevfile: isSafeWorkspaceStart(searchParams) !== undefined,
    debugWorkspaceStart: isDebugWorkspaceStart(searchParams) !== undefined,
    existing: getExistingWorkspaceName(searchParams),
    name: getName(searchParams),
    aiProviders: getAiProviders(searchParams),
  };
}

function getSourceUrl(searchParams: URLSearchParams): string {
  const devworkspaceResourcesUrl = getDevworkspaceResourcesUrl(searchParams);
  if (devworkspaceResourcesUrl !== undefined) {
    return devworkspaceResourcesUrl;
  }
  const factoryUrl = getFactoryUrl(searchParams);
  if (!factoryUrl) {
    return factoryUrl;
  }
  // Decode percent-encoded characters so this value matches workspace.source, which is
  // read via URLSearchParams.get() from the DevWorkspace annotation and therefore has
  // one additional level of decoding applied (e.g. %3F → ?, %3D → =).
  // This fixes comparison failures for airgap sample URLs that are double-encoded in
  // the factory hash (%253Fid%253Dnodejs-express → %3Fid%3Dnodejs-express after first
  // decode, then ?id=nodejs-express after the second decode in workspace.source).
  try {
    return decodeURIComponent(factoryUrl);
  } catch {
    return factoryUrl;
  }
}

function getDevworkspaceResourcesUrl(searchParams: URLSearchParams): string | undefined {
  return searchParams.get(DEV_WORKSPACE_ATTR) === null
    ? undefined
    : (searchParams.get(DEV_WORKSPACE_ATTR) as string);
}

function getFactoryUrl(searchParams: URLSearchParams): string {
  return searchParams.get(FACTORY_URL_ATTR) || '';
}

function getPoliciesCreate(searchParams: URLSearchParams): PoliciesCreate {
  return searchParams.get(POLICIES_CREATE_ATTR) === null
    ? DEFAULT_POLICIES_CREATE
    : (searchParams.get(POLICIES_CREATE_ATTR) as PoliciesCreate);
}

function getStorageType(searchParams: URLSearchParams): che.WorkspaceStorageType | undefined {
  const storageType = searchParams.get(STORAGE_TYPE_ATTR) as che.WorkspaceStorageType;
  if (
    storageType === 'per-workspace' ||
    storageType === 'ephemeral' ||
    storageType === 'per-user'
  ) {
    return storageType;
  }
  // If the storage type is not one of the known types, return undefined
  return undefined;
}

function getEditorId(searchParams: URLSearchParams): string | undefined {
  return searchParams.get(EDITOR_ATTR) || undefined;
}

function getEditorName(searchParams: URLSearchParams): string | undefined {
  return searchParams.get(EDITOR_NAME_ATTR) || undefined;
}

function getEditorImage(searchParams: URLSearchParams): string | undefined {
  return searchParams.get(EDITOR_IMAGE_ATTR) || undefined;
}

function getErrorCode(searchParams: URLSearchParams): ErrorCode | undefined {
  return (searchParams.get(ERROR_CODE_ATTR) as ErrorCode) || undefined;
}

function getRemotes(searchParams: URLSearchParams): string | undefined {
  return searchParams.get(REMOTES_ATTR) || undefined;
}

function getRevision(searchParams: URLSearchParams): string | undefined {
  const revisionParam = searchParams.get(REVISION_ATTR) || undefined;
  if (revisionParam) {
    return revisionParam;
  }
  // Extract branch from a GitHub-style /tree/<branch> factory URL path so that
  // getSameRepoWorkspaces() can match workspaces whose devfile projects were created
  // with checkoutFrom.revision set to that branch name.
  // Only a single path segment is accepted: a remainder containing slashes is ambiguous
  // (a branch with slashes like `feature/foo` is indistinguishable from `main/src/file.ts`),
  // so it is ignored rather than reported as a revision that may include a subpath.
  // Note: getProjectFromLocation.ts uses the same split('/tree/') pattern — if this
  // ever changes (e.g. to support Bitbucket's /src/ paths), update both locations.
  const factoryUrl = getFactoryUrl(searchParams);
  if (factoryUrl) {
    try {
      const url = new URL(factoryUrl);
      const parts = url.pathname.split('/tree/');
      if (parts.length > 1 && parts[1] && !parts[1].includes('/')) {
        return parts[1];
      }
    } catch {
      // not a valid URL, ignore
    }
  }
  return undefined;
}

function buildFactoryId(searchParams: URLSearchParams): string {
  searchParams.sort();
  const factoryParams = new window.URLSearchParams();
  searchParams.forEach((val: string, key: string) => {
    // Skip attributes that are not part of the workspace creation flow
    if (FACTORY_ID_IGNORE_ATTRS.includes(key)) {
      return;
    }
    factoryParams.append(key, val);
  });

  // Decode for readability, but preserve %2B (literal +) so that re-parsing
  // with URLSearchParams does not corrupt + into a space.
  return window.decodeURIComponent(factoryParams.toString().replace(/%2B/gi, '%252B'));
}

function buildOverrideParams(searchParams: URLSearchParams): Record<string, string> | undefined {
  searchParams.sort();
  const overrideParams: Record<string, string> = {};
  searchParams.forEach((val: string, key: string) => {
    if (isOverrideAttr(key)) {
      overrideParams[key] = val;
    }
  });
  if (Object.keys(overrideParams).length === 0) {
    return;
  } else {
    return overrideParams;
  }
}

function isOverrideAttr(attr: string): attr is string {
  return attr.startsWith(OVERRIDE_ATTR_PREFIX);
}

function getImage(searchParams: URLSearchParams): string | undefined {
  return searchParams.get(IMAGE_ATTR) || undefined;
}

function getMemoryLimit(searchParams: URLSearchParams): string | undefined {
  return searchParams.get(MEMORY_LIMIT_ATTR) || undefined;
}

function getCpuLimit(searchParams: URLSearchParams): string | undefined {
  return searchParams.get(CPU_LIMIT_ATTR) || undefined;
}

function isSafeWorkspaceStart(searchParams: URLSearchParams): string | undefined {
  return searchParams.get(USE_DEFAULT_DEVFILE) === null
    ? undefined
    : (searchParams.get(USE_DEFAULT_DEVFILE) as string);
}

function isDebugWorkspaceStart(searchParams: URLSearchParams): string | undefined {
  return searchParams.get(DEBUG_WORKSPACE_START) === null
    ? undefined
    : (searchParams.get(DEBUG_WORKSPACE_START) as string);
}

function getExistingWorkspaceName(searchParams: URLSearchParams): string | undefined {
  return searchParams.get(EXISTING_WORKSPACE_NAME) || undefined;
}

function getName(searchParams: URLSearchParams): string | undefined {
  return searchParams.get(NAME_ATTR) || undefined;
}

function getAiProviders(searchParams: URLSearchParams): string[] {
  const value = searchParams.get(AI_PROVIDER_ATTR);
  if (!value) {
    return [];
  }
  return value
    .split(',')
    .map(s => s.trim())
    .filter(s => s.length > 0);
}
