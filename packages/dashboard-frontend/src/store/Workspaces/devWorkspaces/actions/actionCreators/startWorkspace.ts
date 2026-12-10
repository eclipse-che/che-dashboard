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

import common, { api } from '@eclipse-che/common';

import * as DwApi from '@/services/backend-client/devWorkspaceApi';
import devfileApi from '@/services/devfileApi';
import { DEVWORKSPACE_CHE_EDITOR } from '@/services/devfileApi/devWorkspace/metadata';
import {
  hasAmbiguousInjector,
  refreshAiToolCommands,
  removeGeneratedPathEnv,
  sanitizeStaleAiTools,
  updateOutdatedAiTools,
} from '@/services/helpers/aiTools';
import { isOAuthResponse, OAuthService } from '@/services/oauth';
import { AppThunk } from '@/store';
import { selectAiTools } from '@/store/AiConfig/selectors';
import {
  checkRunningDevWorkspacesClusterLimitExceeded,
  devWorkspacesClusterActionCreators,
} from '@/store/DevWorkspacesCluster';
import { verifyAuthorized } from '@/store/SanityCheck';
import { FACTORY_RESOLVER_NOT_FOUND_ERROR_MESSAGE } from '@/store/Workspaces/devWorkspaces/actions/actionCreators/const';
import {
  checkDevWorkspaceNextStartAnnotation,
  checkRunningWorkspacesLimit,
  getDevWorkspaceClient,
  getWarningFromResponse,
} from '@/store/Workspaces/devWorkspaces/actions/actionCreators/helpers';
import {
  getEditorName,
  getLifeTimeMs,
  updateEditor,
} from '@/store/Workspaces/devWorkspaces/actions/actionCreators/helpers/updateEditor';
import {
  devWorkspacesErrorAction,
  devWorkspacesRequestAction,
  devWorkspacesUpdateAction,
  devWorkspaceWarningUpdateAction,
} from '@/store/Workspaces/devWorkspaces/actions/actions';

export const startWorkspace =
  (_workspace: devfileApi.DevWorkspace, debugWorkspace = false): AppThunk =>
  async (dispatch, getState) => {
    let workspace = getState().devWorkspaces.workspaces.find(
      w => w.metadata.uid === _workspace.metadata.uid,
    );
    if (workspace === undefined) {
      console.warn(`Can't find the target workspace ${_workspace.metadata.name}`);
      return;
    }
    if (workspace.spec.started) {
      console.warn(`Workspace ${_workspace.metadata.name} already started`);
      return;
    }

    try {
      await verifyAuthorized(dispatch, getState);

      try {
        await OAuthService.refreshTokenIfProjectExists(workspace);
      } catch (e: unknown) {
        // Do not interrupt the workspace start, but show a warning notification.
        const warnMessage = getWarningFromResponse(e);
        // Do not dispatch a warning, if the git provider is not supported.
        if (warnMessage && warnMessage !== FACTORY_RESOLVER_NOT_FOUND_ERROR_MESSAGE) {
          dispatch(devWorkspaceWarningUpdateAction({ workspace, warning: warnMessage }));
        }
      }

      await dispatch(
        devWorkspacesClusterActionCreators.requestRunningDevWorkspacesClusterLimitExceeded(),
      );

      dispatch(devWorkspacesRequestAction());

      checkRunningDevWorkspacesClusterLimitExceeded(getState());
      checkRunningWorkspacesLimit(getState());

      await checkDevWorkspaceNextStartAnnotation(getDevWorkspaceClient(), workspace);

      const config = getState().dwServerConfig.config;
      workspace = await getDevWorkspaceClient().managePvcStrategy(workspace, config);

      workspace = await getDevWorkspaceClient().manageContainerSccAttribute(workspace, config);

      workspace = await getDevWorkspaceClient().manageDebugMode(workspace, debugWorkspace);

      // Sanitize stale AI tools and update outdated ones in a single PATCH.
      const aiTools = selectAiTools(getState());
      const aiPatched = sanitizeStaleAiTools(workspace, aiTools);
      const updateSource = aiPatched ?? workspace;
      const aiUpdated = updateOutdatedAiTools(updateSource, aiTools);
      // These two add, remove or re-image components, so the whole template has to go.
      const aiStructural = aiUpdated ?? aiPatched;

      // The migrations below only rewrite a command line or drop one env var, and report the
      // minimal ops for it. Tools on a current image are skipped above, so this is where a
      // workspace created before the node-symlink and PATH fixes picks them up.
      const migrationSource = aiStructural ?? workspace;
      const aiRefreshed = refreshAiToolCommands(migrationSource, aiTools);
      // Hold the PATH migration back when a command could not be refreshed. The generated
      // PATH is what keeps that tool resolvable until its command gains the ~/.local/bin
      // link, so dropping one without the other strands it outside interactive shells.
      const aiPathFixed = hasAmbiguousInjector(migrationSource, aiTools)
        ? null
        : removeGeneratedPathEnv(aiRefreshed?.workspace ?? migrationSource);

      const aiResult = aiPathFixed?.workspace ?? aiRefreshed?.workspace ?? aiStructural;
      if (aiResult && aiStructural) {
        const patchOps: api.IPatch[] = [
          { op: 'replace', path: '/spec/template', value: aiResult.spec.template },
        ];
        // Persist annotation changes (e.g. clearing PENDING_CLEANUP_ANNOTATION)
        if (aiResult.metadata?.annotations) {
          patchOps.push({
            op: 'replace',
            path: '/metadata/annotations',
            value: aiResult.metadata.annotations,
          });
        }

        const { devWorkspace } = await DwApi.patchWorkspace(
          workspace.metadata.namespace,
          workspace.metadata.name,
          patchOps,
        );
        workspace = devWorkspace;
      } else if (aiRefreshed !== null || aiPathFixed !== null) {
        // Nothing structural changed, so patch only what the migrations touched —
        // replacing the whole template would clobber a devfile edit made since we read it.
        // Both op sets index into `workspace`; the refresh only rewrites command lines, so
        // it cannot shift the component indices the PATH migration uses.
        const patchOps = [...(aiRefreshed?.ops ?? []), ...(aiPathFixed?.ops ?? [])];

        // Best-effort. These ops carry `test` guards, so a devfile edit landing between the
        // read and the patch fails them by design. That must not stop the workspace from
        // starting: the legacy spec stays as it is and the next start recomputes and retries.
        try {
          const { devWorkspace } = await DwApi.patchWorkspace(
            workspace.metadata.namespace,
            workspace.metadata.name,
            patchOps,
          );
          workspace = devWorkspace;
        } catch (e) {
          console.warn(`Skipped AI tool migration for ${workspace.metadata.name}.`, e);
        }
      }

      const editorName = getEditorName(workspace);
      const lifeTimeMs = getLifeTimeMs(workspace);
      if (editorName && lifeTimeMs > 30000) {
        await updateEditor(editorName, getState);
      }

      const startingWorkspace = await getDevWorkspaceClient().changeWorkspaceStatus(
        workspace,
        true,
        true,
      );

      const editor = startingWorkspace.metadata.annotations
        ? startingWorkspace.metadata.annotations[DEVWORKSPACE_CHE_EDITOR]
        : undefined;
      const defaultPlugins = getState().dwPlugins.defaultPlugins;
      await getDevWorkspaceClient().onStart(startingWorkspace, defaultPlugins, editor);
      dispatch(devWorkspacesUpdateAction(startingWorkspace));
    } catch (e) {
      // Skip authorization errors. The page is redirecting to an SCM authentication page.
      if (common.helpers.errors.includesAxiosResponse(e) && isOAuthResponse(e.response.data)) {
        return;
      }
      const errorMessage =
        `Failed to start the workspace ${workspace?.metadata.name ?? _workspace.metadata.name}, reason: ` +
        common.helpers.errors.getMessage(e);
      dispatch(devWorkspacesErrorAction(errorMessage));

      throw e;
    }
  };
