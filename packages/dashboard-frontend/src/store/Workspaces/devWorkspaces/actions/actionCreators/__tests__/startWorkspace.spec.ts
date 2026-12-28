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

import common from '@eclipse-che/common';

import devfileApi from '@/services/devfileApi';
import { OAuthService } from '@/services/oauth';
import { RootState } from '@/store';
import { createMockStore } from '@/store/__mocks__/mockActionsTestStore';
import {
  checkRunningDevWorkspacesClusterLimitExceeded,
  devWorkspacesClusterActionCreators,
} from '@/store/DevWorkspacesCluster';
import { verifyAuthorized } from '@/store/SanityCheck';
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
import { startWorkspace } from '@/store/Workspaces/devWorkspaces/actions/actionCreators/startWorkspace';
import {
  devWorkspacesErrorAction,
  devWorkspacesRequestAction,
  devWorkspacesUpdateAction,
  devWorkspaceWarningUpdateAction,
} from '@/store/Workspaces/devWorkspaces/actions/actions';

jest.mock('@/store/SanityCheck');
jest.mock('@/services/oauth');
jest.mock('@/store/Workspaces/devWorkspaces/actions/actionCreators/helpers');
jest.mock('@/store/DevWorkspacesCluster');
jest.mock('@/store/Workspaces/devWorkspaces/actions/actionCreators/helpers/updateEditor');
jest.mock('@eclipse-che/common');

const mockPatchWorkspace = jest.fn();
jest.mock('@/services/backend-client/devWorkspaceApi', () => ({
  patchWorkspace: (...args: unknown[]) => mockPatchWorkspace(...args),
}));

const mockSanitizeStaleAiTools = jest.fn().mockReturnValue(null);
const mockUpdateOutdatedAiTools = jest.fn().mockReturnValue(null);
const mockRefreshAiToolCommands = jest.fn().mockReturnValue(null);
const mockRemoveGeneratedPathEnv = jest.fn().mockReturnValue(null);
const mockHasAmbiguousInjector = jest.fn().mockReturnValue(false);
jest.mock('@/services/helpers/aiTools', () => ({
  sanitizeStaleAiTools: (...args: unknown[]) => mockSanitizeStaleAiTools(...args),
  updateOutdatedAiTools: (...args: unknown[]) => mockUpdateOutdatedAiTools(...args),
  refreshAiToolCommands: (...args: unknown[]) => mockRefreshAiToolCommands(...args),
  removeGeneratedPathEnv: (...args: unknown[]) => mockRemoveGeneratedPathEnv(...args),
  hasAmbiguousInjector: (...args: unknown[]) => mockHasAmbiguousInjector(...args),
}));

const mockNamespace = 'test-namespace';
const mockName = 'test-workspace';
const mockWorkspace = {
  metadata: {
    namespace: mockNamespace,
    name: mockName,
    uid: '1',
    annotations: {},
  },
  spec: {
    started: false,
    template: {},
  },
} as devfileApi.DevWorkspace;

describe('devWorkspaces, actions', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('startWorkspace', () => {
    let store: ReturnType<typeof createMockStore>;
    const mockChangeWorkspaceStatus = jest.fn().mockResolvedValue(mockWorkspace);
    const mockManagePvcStrategy = jest.fn().mockResolvedValue(mockWorkspace);
    const mockManageHostUsersEnvVar = jest.fn().mockResolvedValue(mockWorkspace);
    const mockManageDebugMode = jest.fn().mockResolvedValue(mockWorkspace);
    const mockOnStart = jest.fn().mockResolvedValue(undefined);

    beforeEach(() => {
      store = createMockStore({
        dwPlugins: {
          defaultPlugins: {},
        },
        dwServerConfig: {
          config: {},
        },
        aiConfig: {
          providers: [],
          tools: [],
          defaultAiProviders: [],
          providerKeyExists: {},
          isLoading: false,
          error: undefined,
        },
        devWorkspaces: {
          isLoading: false,
          resourceVersion: '',
          workspaces: [mockWorkspace],
          startedWorkspaces: {},
          warnings: {},
        },
      } as unknown as RootState);

      (getDevWorkspaceClient as jest.Mock).mockReturnValue({
        changeWorkspaceStatus: mockChangeWorkspaceStatus,
        managePvcStrategy: mockManagePvcStrategy,
        manageContainerSccAttribute: mockManageHostUsersEnvVar,
        manageDebugMode: mockManageDebugMode,
        onStart: mockOnStart,
      });

      (verifyAuthorized as jest.Mock).mockResolvedValue(true);
      (OAuthService.refreshTokenIfProjectExists as jest.Mock).mockResolvedValue(undefined);
      (getWarningFromResponse as jest.Mock).mockReturnValue('Warning message');
      (
        devWorkspacesClusterActionCreators.requestRunningDevWorkspacesClusterLimitExceeded as jest.Mock
      ).mockImplementation(() => async () => {});
      (checkRunningDevWorkspacesClusterLimitExceeded as jest.Mock).mockReturnValue(undefined);
      (checkRunningWorkspacesLimit as jest.Mock).mockReturnValue(undefined);
      (checkDevWorkspaceNextStartAnnotation as jest.Mock).mockResolvedValue(undefined);
      (updateEditor as jest.Mock).mockResolvedValue(undefined);
      (getEditorName as jest.Mock).mockReturnValue('custom-editor');
      (getLifeTimeMs as jest.Mock).mockReturnValue(30001);
    });

    it('should handle when the workspace is not found', async () => {
      const mockWorkspaceNotFound = {
        ...mockWorkspace,
        metadata: {
          ...mockWorkspace.metadata,
          uid: '2',
        },
      };
      await store.dispatch(startWorkspace(mockWorkspaceNotFound));

      const actions = store.getActions();
      expect(actions).toHaveLength(0);
    });

    it('should handle when the workspace is already started', async () => {
      const mockStartedWorkspace = {
        ...mockWorkspace,
        spec: {
          ...mockWorkspace.spec,
          started: true,
        },
      };
      const storeWithStartedWorkspace = createMockStore({
        devWorkspaces: {
          isLoading: false,
          resourceVersion: '',
          workspaces: [mockStartedWorkspace],
          startedWorkspaces: {},
          warnings: {},
        },
      } as unknown as RootState);

      await storeWithStartedWorkspace.dispatch(startWorkspace(mockWorkspace));

      const actions = store.getActions();
      expect(actions).toHaveLength(0);
    });

    it('should handle authorization failure', async () => {
      const errorMessage = 'You are not authorized to perform this action';
      (verifyAuthorized as jest.Mock).mockRejectedValueOnce(new Error(errorMessage));

      (common.helpers.errors.getMessage as jest.Mock).mockReturnValueOnce(errorMessage);

      await expect(store.dispatch(startWorkspace(mockWorkspace))).rejects.toThrow(errorMessage);

      const actions = store.getActions();
      expect(actions).toHaveLength(1);
      expect(actions[0]).toEqual(
        devWorkspacesErrorAction(
          `Failed to start the workspace ${mockWorkspace.metadata.name}, reason: ${errorMessage}`,
        ),
      );
    });

    it('should handle OAuth token refresh failure and dispatch a warning', async () => {
      const mockError = {
        response: {
          data: {
            message: 'Invalid token',
          },
        },
      };

      (OAuthService.refreshTokenIfProjectExists as jest.Mock).mockRejectedValueOnce(mockError);
      (getWarningFromResponse as jest.Mock).mockReturnValueOnce('Invalid token for provider');

      // let's stop the workspace start at this point
      // as we want to test the warning dispatch only
      (checkRunningDevWorkspacesClusterLimitExceeded as jest.Mock).mockImplementationOnce(() => {
        throw new Error('Cluster limit exceeded');
      });

      await expect(store.dispatch(startWorkspace(mockWorkspace))).rejects.toThrow();

      const actions = store.getActions();
      expect(actions).toHaveLength(3);
      expect(actions[0]).toEqual(
        devWorkspaceWarningUpdateAction({
          workspace: mockWorkspace,
          warning: 'Invalid token for provider',
        }),
      );
      expect(actions[1]).toEqual(devWorkspacesRequestAction());
      expect(actions[2]).toEqual(devWorkspacesErrorAction(expect.any(String)));
    });

    it('should not dispatch a warning for unsupported provider', async () => {
      const mockError = {
        response: {
          data: {
            message: 'Invalid token',
          },
        },
      };

      (OAuthService.refreshTokenIfProjectExists as jest.Mock).mockRejectedValueOnce(mockError);
      (getWarningFromResponse as jest.Mock).mockReturnValueOnce(
        'Cannot build factory with any of the provided parameters. Please check parameters correctness, and resend query.',
      );

      // let's stop the workspace start at this point
      // as we want to test the warning dispatch only
      (checkRunningDevWorkspacesClusterLimitExceeded as jest.Mock).mockImplementationOnce(() => {
        throw new Error('Cluster limit exceeded');
      });

      await expect(store.dispatch(startWorkspace(mockWorkspace))).rejects.toThrow();

      const actions = store.getActions();
      expect(actions).toHaveLength(2);
      expect(actions[0]).toEqual(devWorkspacesRequestAction());
      expect(actions[1]).toEqual(devWorkspacesErrorAction(expect.any(String)));
    });

    it('should dispatch update action on successful start', async () => {
      await store.dispatch(startWorkspace(mockWorkspace));

      const actions = store.getActions();
      expect(actions).toHaveLength(2);
      expect(actions[0]).toEqual(devWorkspacesRequestAction());
      expect(actions[1]).toEqual(devWorkspacesUpdateAction(mockWorkspace));

      expect(mockChangeWorkspaceStatus).toHaveBeenCalledWith(mockWorkspace, true, true);
    });

    it('should handle errors when starting the workspace', async () => {
      const errorMessage = 'Failed to start';
      const error = new Error(errorMessage);
      mockChangeWorkspaceStatus.mockRejectedValueOnce(error);
      (common.helpers.errors.getMessage as jest.Mock).mockReturnValue(errorMessage);

      await expect(store.dispatch(startWorkspace(mockWorkspace))).rejects.toThrow(error);

      const actions = store.getActions();
      expect(actions).toHaveLength(2);
      expect(actions[0]).toEqual(devWorkspacesRequestAction());
      expect(actions[1]).toEqual(
        devWorkspacesErrorAction(
          `Failed to start the workspace ${mockWorkspace.metadata.name}, reason: ${errorMessage}`,
        ),
      );
    });

    it('should patch workspace with template and annotations when AI tools are sanitized', async () => {
      const patchedWorkspace = {
        ...mockWorkspace,
        metadata: {
          ...mockWorkspace.metadata,
          annotations: { 'che.eclipse.org/pending-ai-cleanup': '' },
        },
        spec: {
          ...mockWorkspace.spec,
          template: { components: [] },
        },
      };
      mockSanitizeStaleAiTools.mockReturnValueOnce(patchedWorkspace);
      mockPatchWorkspace.mockResolvedValueOnce({ devWorkspace: mockWorkspace });

      await store.dispatch(startWorkspace(mockWorkspace));

      expect(mockPatchWorkspace).toHaveBeenCalledWith(mockNamespace, mockName, [
        { op: 'replace', path: '/spec/template', value: patchedWorkspace.spec.template },
        {
          op: 'replace',
          path: '/metadata/annotations',
          value: patchedWorkspace.metadata.annotations,
        },
      ]);
    });

    const REFRESH_OP = {
      op: 'replace',
      path: '/spec/template/commands/1/exec/commandLine',
      value: 'refreshed',
    };
    const PATH_OP = { op: 'remove', path: '/spec/template/components/0/container/env' };

    function buildMigrationResult(
      template: Record<string, unknown>,
      ops: Array<Record<string, unknown>>,
    ) {
      return {
        workspace: {
          ...mockWorkspace,
          metadata: { ...mockWorkspace.metadata, annotations: undefined },
          spec: { ...mockWorkspace.spec, template },
        },
        ops,
      };
    }

    it('should patch only the refreshed command when nothing structural changed', async () => {
      // sanitize and update both return null (image unchanged), so only the command refresh
      // has anything to contribute. Replacing the whole template here would clobber a devfile
      // edit made since the workspace was read, so the targeted op must be used instead.
      const refreshed = buildMigrationResult(
        { commands: [{ id: 'symlink-gemini-cli', exec: { commandLine: 'refreshed' } }] },
        [REFRESH_OP],
      );
      mockRefreshAiToolCommands.mockReturnValueOnce(refreshed);
      mockPatchWorkspace.mockResolvedValueOnce({ devWorkspace: mockWorkspace });

      await store.dispatch(startWorkspace(mockWorkspace));

      expect(mockPatchWorkspace).toHaveBeenCalledWith(mockNamespace, mockName, [REFRESH_OP]);
    });

    it('should patch only the stripped PATH env var when nothing structural changed', async () => {
      const pathFixed = buildMigrationResult(
        { components: [{ name: 'editor', container: { image: 'che-code:latest' } }] },
        [PATH_OP],
      );
      mockRemoveGeneratedPathEnv.mockReturnValueOnce(pathFixed);
      mockPatchWorkspace.mockResolvedValueOnce({ devWorkspace: mockWorkspace });

      await store.dispatch(startWorkspace(mockWorkspace));

      expect(mockPatchWorkspace).toHaveBeenCalledWith(mockNamespace, mockName, [PATH_OP]);
    });

    it('should combine the ops of both migrations', async () => {
      const refreshed = buildMigrationResult({ commands: [] }, [REFRESH_OP]);
      const pathFixed = buildMigrationResult({ components: [] }, [PATH_OP]);
      mockRefreshAiToolCommands.mockReturnValueOnce(refreshed);
      mockRemoveGeneratedPathEnv.mockReturnValueOnce(pathFixed);
      mockPatchWorkspace.mockResolvedValueOnce({ devWorkspace: mockWorkspace });

      await store.dispatch(startWorkspace(mockWorkspace));

      expect(mockPatchWorkspace).toHaveBeenCalledWith(mockNamespace, mockName, [
        REFRESH_OP,
        PATH_OP,
      ]);
    });

    it('should replace the whole template when a structural pass also changed it', async () => {
      // sanitizeStaleAiTools adds and removes components, so the migrations' index-based ops
      // are no longer valid against the stored resource — the full template must go.
      const sanitized = {
        ...mockWorkspace,
        metadata: { ...mockWorkspace.metadata, annotations: undefined },
        spec: { ...mockWorkspace.spec, template: { components: [] } },
      };
      const pathFixed = buildMigrationResult({ components: [], commands: [] }, [PATH_OP]);
      mockSanitizeStaleAiTools.mockReturnValueOnce(sanitized);
      mockRemoveGeneratedPathEnv.mockReturnValueOnce(pathFixed);
      mockPatchWorkspace.mockResolvedValueOnce({ devWorkspace: mockWorkspace });

      await store.dispatch(startWorkspace(mockWorkspace));

      expect(mockPatchWorkspace).toHaveBeenCalledWith(mockNamespace, mockName, [
        { op: 'replace', path: '/spec/template', value: pathFixed.workspace.spec.template },
      ]);
    });

    it('should run the PATH migration on the result of the earlier AI passes', async () => {
      const refreshed = buildMigrationResult({ commands: [{ id: 'symlink-gemini-cli' }] }, [
        REFRESH_OP,
      ]);
      mockRefreshAiToolCommands.mockReturnValueOnce(refreshed);
      mockPatchWorkspace.mockResolvedValueOnce({ devWorkspace: mockWorkspace });

      await store.dispatch(startWorkspace(mockWorkspace));

      expect(mockRemoveGeneratedPathEnv).toHaveBeenCalledWith(refreshed.workspace);
    });

    it('should skip the PATH migration when an injector image is ambiguous', async () => {
      // The command cannot be refreshed, so it never gains the ~/.local/bin link. Dropping
      // the generated PATH too would strand the tool outside an interactive shell.
      // No mockReturnValueOnce for removeGeneratedPathEnv here on purpose: this suite has no
      // mock reset between cases, so a queued value the gate prevents from being consumed
      // would leak into the next test.
      mockHasAmbiguousInjector.mockReturnValueOnce(true);

      await store.dispatch(startWorkspace(mockWorkspace));

      expect(mockRemoveGeneratedPathEnv).not.toHaveBeenCalled();
      expect(mockPatchWorkspace).not.toHaveBeenCalled();
    });

    it('should still start the workspace when the migration patch is rejected', async () => {
      // The ops carry `test` guards, so a devfile edit landing between the read and the
      // patch fails them by design. A migration must not block the start: the legacy spec
      // stays put and the next start recomputes and retries.
      mockRefreshAiToolCommands.mockReturnValueOnce(
        buildMigrationResult({ commands: [] }, [REFRESH_OP]),
      );
      mockPatchWorkspace.mockRejectedValueOnce(new Error('412 precondition failed'));

      await expect(store.dispatch(startWorkspace(mockWorkspace))).resolves.not.toThrow();

      expect(mockPatchWorkspace).toHaveBeenCalledWith(mockNamespace, mockName, [REFRESH_OP]);
      expect(mockChangeWorkspaceStatus).toHaveBeenCalledWith(mockWorkspace, true, true);
      expect(store.getActions()).not.toContainEqual(
        expect.objectContaining({ type: devWorkspacesErrorAction.type }),
      );
    });

    it('should still fail the start when a structural patch is rejected', async () => {
      // Unchanged from before: sanitize/update do real work, so their patch stays fatal.
      const error = new Error('structural patch failed');
      mockSanitizeStaleAiTools.mockReturnValueOnce({
        ...mockWorkspace,
        metadata: { ...mockWorkspace.metadata, annotations: undefined },
        spec: { ...mockWorkspace.spec, template: { components: [] } },
      });
      mockPatchWorkspace.mockRejectedValueOnce(error);
      (common.helpers.errors.getMessage as jest.Mock).mockReturnValue(error.message);

      await expect(store.dispatch(startWorkspace(mockWorkspace))).rejects.toThrow(error);
    });

    it('should patch workspace with template only when annotations are absent', async () => {
      const patchedWorkspace = {
        ...mockWorkspace,
        metadata: { ...mockWorkspace.metadata, annotations: undefined },
        spec: {
          ...mockWorkspace.spec,
          template: { components: [] },
        },
      };
      mockSanitizeStaleAiTools.mockReturnValueOnce(patchedWorkspace);
      mockPatchWorkspace.mockResolvedValueOnce({ devWorkspace: mockWorkspace });

      await store.dispatch(startWorkspace(mockWorkspace));

      expect(mockPatchWorkspace).toHaveBeenCalledWith(mockNamespace, mockName, [
        { op: 'replace', path: '/spec/template', value: patchedWorkspace.spec.template },
      ]);
    });
  });
});
