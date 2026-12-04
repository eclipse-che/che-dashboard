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
import {
  AlertVariant,
  Button,
  FormGroup,
  FormGroupLabelHelp,
  Popover,
} from '@patternfly/react-core';
import { PencilAltIcon } from '@patternfly/react-icons';
import { createSelector } from '@reduxjs/toolkit';
import React from 'react';
import { connect, ConnectedProps } from 'react-redux';

import { lazyInject } from '@/inversify.config';
import { EditorSelectorModal } from '@/pages/WorkspaceDetails/OverviewTab/Editor/SelectorModal';
import overviewStyles from '@/pages/WorkspaceDetails/OverviewTab/index.module.css';
import { AppAlerts } from '@/services/alerts/appAlerts';
import {
  filterEditors,
  getCurrentEditorId,
  getCurrentEditorLabel,
  isEditorFilteredOut,
} from '@/services/helpers/editor';
import getRandomString from '@/services/helpers/random';
import { Workspace } from '@/services/workspace-adapter';
import { RootState } from '@/store';
import { selectCurrentArchitecture } from '@/store/ClusterConfig/selectors';
import { selectEditors } from '@/store/Plugins/chePlugins/selectors';
import { selectEditorsVisibility } from '@/store/ServerConfig';
import { changeWorkspaceEditor } from '@/store/Workspaces/devWorkspaces/actions/actionCreators/changeWorkspaceEditor';

export type Props = MappedProps & {
  readonly: boolean;
  workspace: Workspace;
};

type State = {
  isSelectorOpen: boolean;
};

export class EditorFormGroup extends React.PureComponent<Props, State> {
  @lazyInject(AppAlerts)
  private appAlerts: AppAlerts;

  state: State = { isSelectorOpen: false };

  /**
   * Editors offered in the Change Editor modal, under the Create Workspace visibility rules.
   * Memoized: a new array on every render resets the open modal to its initial state.
   */
  private readonly selectEditorsForModal = createSelector(
    (props: Props) => props.editors,
    (props: Props) => props.currentArchitecture,
    (props: Props) => props.editorsVisibility,
    filterEditors,
  );

  /** True when the workspace runs on a registry editor the visibility rules no longer offer. */
  private get isCurrentEditorHidden(): boolean {
    const { editors, workspace, currentArchitecture, editorsVisibility } = this.props;
    return isEditorFilteredOut(
      getCurrentEditorId(workspace),
      editors,
      currentArchitecture,
      editorsVisibility,
    );
  }

  private async handleConfirm(newEditorId: string): Promise<void> {
    const { workspace, changeEditor } = this.props;
    this.setState({ isSelectorOpen: false });
    try {
      await changeEditor(workspace, newEditorId);
      this.appAlerts.showAlert({
        key: 'editor-change-' + getRandomString(4),
        title: 'Workspace has been updated',
        variant: AlertVariant.success,
      });
    } catch (e) {
      this.appAlerts.showAlert({
        key: 'editor-change-error-' + getRandomString(4),
        title: common.helpers.errors.getMessage(e),
        variant: AlertVariant.danger,
      });
    }
  }

  public render(): React.ReactNode {
    const { readonly, workspace, editors } = this.props;
    const { isSelectorOpen } = this.state;
    // the complete list, so a workspace on a hidden editor still shows a name, not a raw ID
    const label = getCurrentEditorLabel(workspace, editors);
    const currentEditorId = getCurrentEditorId(workspace);

    return (
      <FormGroup
        label="Editor"
        fieldId="editor"
        labelHelp={
          <Popover bodyContent="The IDE used to open this workspace. You can change it when the workspace is stopped.">
            <FormGroupLabelHelp aria-label="More info for Editor" />
          </Popover>
        }
      >
        {readonly && <span className={overviewStyles.readonly}>{label}</span>}
        {!readonly && (
          <span className={overviewStyles.editable}>
            {label}
            <Button
              data-testid="overview-editor-edit-toggle"
              variant="plain"
              onClick={() => this.setState({ isSelectorOpen: true })}
              aria-label="Change editor"
              title="Change editor"
            >
              <PencilAltIcon />
            </Button>
          </span>
        )}
        <EditorSelectorModal
          isOpen={isSelectorOpen}
          currentEditorId={currentEditorId}
          isCurrentEditorHidden={this.isCurrentEditorHidden}
          editors={this.selectEditorsForModal(this.props)}
          onConfirm={editorId => this.handleConfirm(editorId)}
          onClose={() => this.setState({ isSelectorOpen: false })}
        />
      </FormGroup>
    );
  }
}

const mapStateToProps = (state: RootState) => ({
  editors: selectEditors(state),
  currentArchitecture: selectCurrentArchitecture(state),
  editorsVisibility: selectEditorsVisibility(state),
});

const mapDispatchToProps = {
  changeEditor: changeWorkspaceEditor,
};

const connector = connect(mapStateToProps, mapDispatchToProps);
type MappedProps = ConnectedProps<typeof connector>;
export default connector(EditorFormGroup);
