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

import { CustomEditorModal } from '@/components/EditorSelector/CustomEditorModal';
import getComponentRenderer, { screen } from '@/services/__mocks__/getComponentRenderer';

const { renderComponent } = getComponentRenderer(getComponent);

const mockOnClose = jest.fn();
const mockOnSave = jest.fn();

// the definition field is a single-line input, so the devfile is given in flow style
const editorDevfile = '{schemaVersion: 2.2.2, metadata: {name: che-code}}';

function getComponent(isOpen = true) {
  return <CustomEditorModal isOpen={isOpen} onClose={mockOnClose} onSave={mockOnSave} />;
}

describe('CustomEditorModal', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  test('modal is rendered', () => {
    renderComponent();

    expect(screen.getByTestId('custom-editor-modal')).toBeInTheDocument();
  });

  test('the title and the docs link are shown', () => {
    renderComponent();

    expect(screen.getByText('Custom Editor Configuration')).toBeInTheDocument();
    expect(screen.getByTestId('custom-editor-docs-link')).toHaveTextContent(
      'Learn more about custom editors',
    );
  });

  test('the definition hint is shown', () => {
    renderComponent();

    expect(screen.getByTestId('custom-editor-definition-hint')).toHaveTextContent(
      'Default editor will be used if no definition is provided.',
    );
  });

  test('only the definition and the image are asked for', () => {
    renderComponent();

    expect(screen.getByTestId('custom-editor-definition-input')).toBeInTheDocument();
    expect(screen.getByTestId('custom-editor-image-input')).toBeInTheDocument();
    expect(screen.queryByTestId('custom-editor-name-input')).toBeNull();
  });

  describe('saving', () => {
    test('save is disabled while both fields are empty', () => {
      renderComponent();

      expect(screen.getByTestId('custom-editor-save-button')).toBeDisabled();
    });

    test('an image on its own is enough to save', async () => {
      renderComponent();

      await userEvent.type(screen.getByTestId('custom-editor-image-input'), 'quay.io/my/editor');

      expect(screen.getByTestId('custom-editor-save-button')).not.toBeDisabled();
    });

    test('a definition on its own is enough to save', async () => {
      renderComponent();

      await userEvent.type(screen.getByTestId('custom-editor-definition-input'), 'che-code');

      expect(screen.getByTestId('custom-editor-save-button')).not.toBeDisabled();
    });

    test('the editor name is read from metadata.name of the definition', async () => {
      renderComponent();

      await userEvent.click(screen.getByTestId('custom-editor-definition-input'));
      await userEvent.paste(editorDevfile);
      await userEvent.click(screen.getByTestId('custom-editor-save-button'));

      expect(mockOnSave).toHaveBeenCalledWith(editorDevfile, undefined, 'che-code');
    });

    test('a definition without a name is saved without one', async () => {
      renderComponent();

      await userEvent.type(screen.getByTestId('custom-editor-definition-input'), 'che-code');
      await userEvent.type(screen.getByTestId('custom-editor-image-input'), 'quay.io/my/editor');
      await userEvent.click(screen.getByTestId('custom-editor-save-button'));

      expect(mockOnSave).toHaveBeenCalledWith('che-code', 'quay.io/my/editor', undefined);
    });

    test('an empty definition is saved as undefined', async () => {
      renderComponent();

      await userEvent.type(screen.getByTestId('custom-editor-image-input'), 'quay.io/my/editor');
      await userEvent.click(screen.getByTestId('custom-editor-save-button'));

      expect(mockOnSave).toHaveBeenCalledWith(undefined, 'quay.io/my/editor', undefined);
    });

    test('clicking cancel calls onClose', async () => {
      renderComponent();

      await userEvent.click(screen.getByTestId('custom-editor-cancel-button'));

      expect(mockOnClose).toHaveBeenCalled();
    });
  });

  test('the form is cleared when the modal is reopened', async () => {
    const { reRenderComponent } = renderComponent(true);

    await userEvent.type(screen.getByTestId('custom-editor-image-input'), 'abandoned');

    reRenderComponent(false);
    reRenderComponent(true);

    expect(screen.getByTestId('custom-editor-definition-input')).toHaveValue('');
    expect(screen.getByTestId('custom-editor-image-input')).toHaveValue('');
  });
});
