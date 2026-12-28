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

import { MockStoreBuilder } from '@/store/__mocks__/mockStore';
import { clusterConfigReceiveAction } from '@/store/ClusterConfig/actions';
import { reducer, unloadedState } from '@/store/ClusterConfig/reducer';
import { selectAgentSandboxEnabled } from '@/store/ClusterConfig/selectors';

describe('ClusterConfig', () => {
  describe('reducer', () => {
    test('agentSandboxEnabled defaults to false', () => {
      expect(unloadedState.clusterConfig.agentSandboxEnabled).toBe(false);
    });

    test('agentSandboxEnabled is stored when the cluster config is received', () => {
      const state = reducer(
        unloadedState,
        clusterConfigReceiveAction({
          runningWorkspacesLimit: 1,
          allWorkspacesLimit: -1,
          githubDeviceAuthEnabled: false,
          agentSandboxEnabled: true,
        }),
      );
      expect(state.clusterConfig.agentSandboxEnabled).toBe(true);
    });
  });

  describe('selectAgentSandboxEnabled', () => {
    test('returns true when agent sandbox is enabled', () => {
      const state = new MockStoreBuilder()
        .withClusterConfig({ agentSandboxEnabled: true })
        .build()
        .getState();
      expect(selectAgentSandboxEnabled(state)).toBe(true);
    });

    test('returns false when agent sandbox is disabled', () => {
      const state = new MockStoreBuilder()
        .withClusterConfig({ agentSandboxEnabled: false })
        .build()
        .getState();
      expect(selectAgentSandboxEnabled(state)).toBe(false);
    });

    test('returns false when the cluster config is not loaded', () => {
      const state = new MockStoreBuilder().withClusterConfig().build().getState();
      expect(selectAgentSandboxEnabled(state)).toBe(false);
    });
  });
});
