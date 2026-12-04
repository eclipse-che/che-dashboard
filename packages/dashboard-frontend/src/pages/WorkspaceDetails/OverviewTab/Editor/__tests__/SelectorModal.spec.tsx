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

import userEvent from '@testing-library/user-event';
import React from 'react';

import { EditorSelectorModal } from '@/pages/WorkspaceDetails/OverviewTab/Editor/SelectorModal';
import getComponentRenderer, { screen } from '@/services/__mocks__/getComponentRenderer';
import { che } from '@/services/models';

const { renderComponent } = getComponentRenderer(getComponent);

function makePlugin(
  publisher: string,
  name: string,
  version: string,
  displayName: string,
): che.Plugin {
  return {
    id: `${publisher}/${name}/${version}`,
    name,
    publisher,
    displayName,
    type: 'Che Editor',
    version,
    icon: '<svg/>',
    iconMediatype: 'image/svg+xml',
    links: { devfile: '' },
  };
}

const editors: che.Plugin[] = [
  {
    ...makePlugin('che-incubator', 'che-code', 'latest', 'VS Code - Open Source'),
    description: 'Microsoft Visual Studio Code - Open Source IDE for Eclipse Che',
  },
  makePlugin('che-incubator', 'che-code', 'insiders', 'VS Code - Open Source'),
  makePlugin('che-incubator', 'che-idea-server', 'latest', 'JetBrains IntelliJ IDEA'),
];

const mockOnConfirm = jest.fn();
const mockOnClose = jest.fn();

function getComponent(
  isOpen: boolean,
  currentEditorId: string | undefined,
  editorsOverride: che.Plugin[] = editors,
  isCurrentEditorHidden = false,
): React.ReactElement {
  return (
    <EditorSelectorModal
      isOpen={isOpen}
      currentEditorId={currentEditorId}
      isCurrentEditorHidden={isCurrentEditorHidden}
      editors={editorsOverride}
      onConfirm={mockOnConfirm}
      onClose={mockOnClose}
    />
  );
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('EditorSelectorModal', () => {
  it('renders nothing when isOpen is false', () => {
    renderComponent(false, undefined);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders a dialog when isOpen is true', () => {
    renderComponent(true, undefined);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Change Editor')).toBeInTheDocument();
  });

  it('renders one radio per editor group', () => {
    renderComponent(true, undefined);
    const radios = screen.getAllByRole('radio');
    // 2 groups: che-code, che-idea-server
    expect(radios).toHaveLength(2);
  });

  it('pre-selects the radio that matches currentEditorId', () => {
    renderComponent(true, 'che-incubator/che-idea-server/latest');
    const radio = screen.getByRole('radio', { name: /JetBrains IntelliJ IDEA/i });
    expect(radio).toBeChecked();
  });

  it('Save button is disabled when selection has not changed', () => {
    renderComponent(true, 'che-incubator/che-code/latest');
    expect(screen.getByRole('button', { name: /Save/i })).toBeDisabled();
  });

  it('Save button is disabled when there are no editors to select', () => {
    renderComponent(true, undefined, []);
    expect(screen.getByText('No editors are available.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save/i })).toBeDisabled();
  });

  it('Save button becomes enabled after selecting a different editor', async () => {
    renderComponent(true, 'che-incubator/che-code/latest');
    await userEvent.click(screen.getByRole('radio', { name: /JetBrains IntelliJ IDEA/i }));
    expect(screen.getByRole('button', { name: /Save/i })).not.toBeDisabled();
  });

  it('calls onConfirm with the selected editor id on Save', async () => {
    renderComponent(true, 'che-incubator/che-code/latest');
    await userEvent.click(screen.getByRole('radio', { name: /JetBrains IntelliJ IDEA/i }));
    await userEvent.click(screen.getByRole('button', { name: /Save/i }));
    expect(mockOnConfirm).toHaveBeenCalledWith('che-incubator/che-idea-server/latest');
  });

  it('calls onClose on Cancel', async () => {
    renderComponent(true, 'che-incubator/che-code/latest');
    await userEvent.click(screen.getByRole('button', { name: /Cancel/i }));
    expect(mockOnClose).toHaveBeenCalled();
  });

  it('shows a version label for every editor group', () => {
    renderComponent(true, undefined);
    // VS Code (2 versions) defaults to 'insiders' (highest priority), IntelliJ shows 'latest'
    expect(screen.getByText('insiders')).toBeInTheDocument();
    expect(screen.getByText('latest')).toBeInTheDocument();
  });

  it('shows version dropdown trigger for editors with multiple versions', () => {
    renderComponent(true, undefined);
    expect(
      screen.getByRole('button', { name: /VS Code - Open Source version options/i }),
    ).toBeInTheDocument();
  });

  it('does NOT show version dropdown for editors with a single version', () => {
    renderComponent(true, undefined);
    expect(
      screen.queryByRole('button', { name: /JetBrains IntelliJ IDEA version options/i }),
    ).not.toBeInTheDocument();
  });

  it('updates selected version when a version is chosen from the dropdown', async () => {
    renderComponent(true, 'che-incubator/che-code/latest');
    await userEvent.click(
      screen.getByRole('button', { name: /VS Code - Open Source version options/i }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'insiders' }));
    expect(screen.getByText('insiders')).toBeInTheDocument();
  });

  it('calls onConfirm with the correct version when a non-default version is selected then confirmed', async () => {
    renderComponent(true, 'che-incubator/che-code/latest');
    await userEvent.click(
      screen.getByRole('button', { name: /VS Code - Open Source version options/i }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'insiders' }));
    await userEvent.click(screen.getByRole('button', { name: /Save/i }));
    expect(mockOnConfirm).toHaveBeenCalledWith('che-incubator/che-code/insiders');
  });

  it('filters editors by display name', async () => {
    renderComponent(true, undefined);
    const filter = screen.getByRole('searchbox', { name: /Filter editors by/i });
    await userEvent.type(filter, 'JetBrains');
    expect(screen.queryByRole('radio', { name: /VS Code/i })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /JetBrains IntelliJ IDEA/i })).toBeInTheDocument();
  });

  it('filters editors by version string', async () => {
    renderComponent(true, undefined);
    const filter = screen.getByRole('searchbox', { name: /Filter editors by/i });
    await userEvent.type(filter, 'insiders');
    expect(screen.getByRole('radio', { name: /VS Code/i })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /JetBrains/i })).not.toBeInTheDocument();
  });

  it('filters editors by description text', async () => {
    renderComponent(true, undefined);
    const filter = screen.getByRole('searchbox', { name: /Filter editors by/i });
    await userEvent.type(filter, 'Open Source IDE');
    expect(screen.getByRole('radio', { name: /VS Code/i })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /JetBrains/i })).not.toBeInTheDocument();
  });

  it('shows "No editors match the filter" when filter yields no results', async () => {
    renderComponent(true, undefined);
    const filter = screen.getByRole('searchbox', { name: /Filter editors by/i });
    await userEvent.type(filter, 'NonExistentEditor');
    expect(screen.getByText('No editors match the filter.')).toBeInTheDocument();
  });

  it('does not show the current editor when the rules no longer offer it', () => {
    renderComponent(true, 'che-incubator/che-code/latest', [editors[2]], true);

    // neither as a selectable radio nor as the raw id with a custom tag
    expect(screen.queryByRole('radio', { name: /VS Code - Open Source/i })).not.toBeInTheDocument();
    expect(screen.queryByText('che-incubator/che-code/latest')).not.toBeInTheDocument();
    expect(screen.queryByText('custom')).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /JetBrains IntelliJ IDEA/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save/i })).toBeDisabled();
  });

  it('falls back to an offered version when the current one is filtered out', async () => {
    // the group keeps only `latest`, while the workspace runs the filtered out `next`
    renderComponent(true, 'che-incubator/che-code/next', [editors[0], editors[2]]);

    expect(screen.getByRole('radio', { name: 'VS Code - Open Source latest' })).toBeChecked();
    expect(screen.queryByText('next')).not.toBeInTheDocument();

    // the fallback differs from the current editor, so it can be saved right away
    const saveButton = screen.getByRole('button', { name: /Save/i });
    expect(saveButton).not.toBeDisabled();
    await userEvent.click(saveButton);
    expect(mockOnConfirm).toHaveBeenCalledWith('che-incubator/che-code/latest');
  });

  it('keeps the current version when the group still offers it', () => {
    renderComponent(true, 'che-incubator/che-code/insiders');

    expect(screen.getByRole('radio', { name: /VS Code - Open Source insiders/i })).toBeChecked();
    expect(screen.getByRole('button', { name: /Save/i })).toBeDisabled();
  });

  it('shows a custom label when currentEditorId does not match any known editor', () => {
    renderComponent(true, 'custom-publisher/my-editor/dev');
    expect(screen.getByText('custom-publisher/my-editor/dev')).toBeInTheDocument();
    expect(screen.getByText('custom')).toBeInTheDocument();
  });

  it('preserves preselected version when switching editor group and back', async () => {
    // When insiders is listed first but current editor is latest, switching away and back
    // must NOT reset the version to insiders (the first/default in the list).
    const editorsInsidersFirst: che.Plugin[] = [
      makePlugin('che-incubator', 'che-code', 'insiders', 'VS Code - Open Source'),
      makePlugin('che-incubator', 'che-code', 'latest', 'VS Code - Open Source'),
      makePlugin('che-incubator', 'che-idea-server', 'latest', 'JetBrains IntelliJ IDEA'),
    ];
    function localGetComponent(isOpen: boolean, currentEditorId: string | undefined) {
      return (
        <EditorSelectorModal
          isOpen={isOpen}
          currentEditorId={currentEditorId}
          isCurrentEditorHidden={false}
          editors={editorsInsidersFirst}
          onConfirm={mockOnConfirm}
          onClose={mockOnClose}
        />
      );
    }
    const { renderComponent: renderLocal } = getComponentRenderer(localGetComponent);
    renderLocal(true, 'che-incubator/che-code/latest');

    // Switch to IntelliJ
    await userEvent.click(screen.getByRole('radio', { name: /JetBrains IntelliJ IDEA/i }));
    // Switch back to VS Code
    await userEvent.click(screen.getByRole('radio', { name: /VS Code - Open Source/i }));

    // Save is disabled because we're back to the original selection (latest, not insiders)
    expect(screen.getByRole('button', { name: /Save/i })).toBeDisabled();
  });

  it('preserves explicitly chosen version when switching away and back', async () => {
    // Start with latest, change to insiders, switch to IntelliJ, switch back → still insiders
    renderComponent(true, 'che-incubator/che-code/latest');

    // Change version to insiders via dropdown
    await userEvent.click(
      screen.getByRole('button', { name: /VS Code - Open Source version options/i }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'insiders' }));

    // Switch to IntelliJ
    await userEvent.click(screen.getByRole('radio', { name: /JetBrains IntelliJ IDEA/i }));

    // Switch back to VS Code
    await userEvent.click(screen.getByRole('radio', { name: /VS Code - Open Source/i }));

    // Should confirm with insiders, not latest
    await userEvent.click(screen.getByRole('button', { name: /Save/i }));
    expect(mockOnConfirm).toHaveBeenCalledWith('che-incubator/che-code/insiders');
  });

  it('resets version selection when modal is reopened', async () => {
    const { reRenderComponent } = renderComponent(true, 'che-incubator/che-code/latest');

    // Change version to insiders — Save becomes enabled
    await userEvent.click(
      screen.getByRole('button', { name: /VS Code - Open Source version options/i }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'insiders' }));
    expect(screen.getByRole('button', { name: /Save/i })).not.toBeDisabled();

    // Close and reopen modal — selection must reset to current editor (latest), Save disabled
    reRenderComponent(false, 'che-incubator/che-code/latest');
    reRenderComponent(true, 'che-incubator/che-code/latest');
    expect(screen.getByRole('button', { name: /Save/i })).toBeDisabled();
  });

  it('resets the filter when the modal is closed then reopened', async () => {
    const { reRenderComponent } = renderComponent(true, undefined);
    // apply a filter
    await userEvent.type(
      screen.getByRole('searchbox', { name: /Filter editors by/i }),
      'JetBrains',
    );
    expect(screen.queryByRole('radio', { name: /VS Code/i })).not.toBeInTheDocument();

    // close
    reRenderComponent(false, undefined);
    // reopen — filter must be cleared
    reRenderComponent(true, undefined);
    expect(screen.getByRole('radio', { name: /VS Code/i })).toBeInTheDocument();
  });
});
