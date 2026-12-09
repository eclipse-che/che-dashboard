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
  Button,
  ButtonVariant,
  Form,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  TextInput,
} from '@patternfly/react-core';
import { InfoIcon } from '@patternfly/react-icons';
import React from 'react';

import { parseEditorDefinition } from '@/components/EditorSelector/CustomEditorModal/helpers';
import { DOCS_DEFINING_A_COMMON_IDE } from '@/components/EditorSelector/DocsLink';

export type Props = {
  isOpen: boolean;
  onClose: () => void;
  onSave: (
    editorDefinition: string | undefined,
    editorImage: string | undefined,
    editorName: string | undefined,
  ) => void;
};

export type State = {
  editorDefinition: string;
  editorImage: string;
};

const EMPTY_STATE: State = {
  editorDefinition: '',
  editorImage: '',
};

export class CustomEditorModal extends React.PureComponent<Props, State> {
  constructor(props: Props) {
    super(props);

    this.state = EMPTY_STATE;
  }

  public componentDidUpdate(prevProps: Readonly<Props>): void {
    // the modal stays mounted, so the fields are cleared every time it opens
    if (this.props.isOpen && !prevProps.isOpen) {
      this.setState(EMPTY_STATE);
    }
  }

  private handleSave(): void {
    const { editorDefinition, editorImage } = this.state;

    // the editor name is the `metadata.name` of the definition, so it is read
    // back from the document instead of being asked for in its own field
    const { name } = parseEditorDefinition(editorDefinition);

    this.props.onSave(editorDefinition || undefined, editorImage || undefined, name);
  }

  render(): React.ReactElement {
    const { isOpen } = this.props;
    const { editorDefinition, editorImage } = this.state;

    const isEmpty = editorDefinition === '' && editorImage === '';

    return (
      <Modal
        isOpen={isOpen}
        onClose={() => this.props.onClose()}
        variant="medium"
        aria-labelledby="custom-editor-title"
        aria-describedby="custom-editor-description"
        data-testid="custom-editor-modal"
      >
        <ModalHeader
          title="Custom Editor Configuration"
          labelId="custom-editor-title"
          descriptorId="custom-editor-description"
          description={
            <>
              Run an editor that is not in the list. Provide its definition, and optionally a
              container image to replace the default one.{' '}
              <Button
                component="a"
                href={DOCS_DEFINING_A_COMMON_IDE}
                variant={ButtonVariant.link}
                isInline
                target="_blank"
                data-testid="custom-editor-docs-link"
              >
                Learn more about custom editors
              </Button>
            </>
          }
        />
        <ModalBody>
          <Form onSubmit={e => e.preventDefault()}>
            <FormGroup label="Editor Definition" fieldId="editor-definition">
              <TextInput
                id="editor-definition"
                aria-label="Editor Definition"
                value={editorDefinition}
                onChange={(_event, value) => this.setState({ editorDefinition: value.trim() })}
                placeholder="Enter the link to a container editor definition URL or an editor id"
                data-testid="custom-editor-definition-input"
              />
              <FormHelperText>
                <HelperText>
                  <HelperTextItem icon={<InfoIcon />} data-testid="custom-editor-definition-hint">
                    Default editor will be used if no definition is provided.
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            </FormGroup>

            <FormGroup label="Editor Image" fieldId="editor-image">
              <TextInput
                id="editor-image"
                aria-label="Editor Image"
                value={editorImage}
                onChange={(_event, value) => this.setState({ editorImage: value.trim() })}
                placeholder="Enter an editor container image"
                data-testid="custom-editor-image-input"
              />
            </FormGroup>
          </Form>
        </ModalBody>
        <ModalFooter>
          <Button
            variant={ButtonVariant.primary}
            onClick={() => this.handleSave()}
            isDisabled={isEmpty}
            data-testid="custom-editor-save-button"
          >
            Save Configuration
          </Button>
          <Button
            variant={ButtonVariant.link}
            onClick={() => this.props.onClose()}
            data-testid="custom-editor-cancel-button"
          >
            Cancel
          </Button>
        </ModalFooter>
      </Modal>
    );
  }
}
