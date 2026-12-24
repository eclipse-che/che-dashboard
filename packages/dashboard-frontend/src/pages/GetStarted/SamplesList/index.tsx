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
  Content,
  Panel,
  PanelHeader,
  PanelMain,
  PanelMainBody,
  Title,
} from '@patternfly/react-core';
import React from 'react';
import { connect, ConnectedProps } from 'react-redux';

import SamplesListGallery from '@/pages/GetStarted/SamplesList/Gallery';
import SamplesListToolbar from '@/pages/GetStarted/SamplesList/Toolbar';
import { ROUTE } from '@/Routes';
import { FactoryLocationAdapter } from '@/services/factory-location-adapter';
import {
  AI_PROVIDER_ATTR,
  DEV_WORKSPACE_ATTR,
  EDITOR_ATTR,
  EDITOR_IMAGE_ATTR,
  EDITOR_NAME_ATTR,
  FACTORY_URL_ATTR,
  NAME_ATTR,
  OVERRIDE_ATTR_PREFIX,
  POLICIES_CREATE_ATTR,
  PROPAGATE_FACTORY_ATTRS,
  STORAGE_TYPE_ATTR,
} from '@/services/helpers/factoryFlow/buildFactoryParams';
import { che } from '@/services/models';
import { RootState } from '@/store';
import {
  DevfileRegistryMetadata,
  selectMetadataFiltered,
} from '@/store/DevfileRegistries/selectors';
import { selectDefaultEditor } from '@/store/Plugins/devWorkspacePlugins/selectors';
import { selectPvcStrategy } from '@/store/ServerConfig/selectors';

export type Props = {
  editorDefinition: string | undefined;
  editorImage: string | undefined;
  customEditorName?: string;
  aiProviders?: string[];
  presetFilter: string | undefined;
} & MappedProps;

type State = {
  isTemporary: boolean;
  isCreateNewIfExist: boolean;
  customWorkspaceName: string;
};

class SamplesList extends React.PureComponent<Props, State> {
  constructor(props: Props) {
    super(props);

    this.state = {
      isTemporary: this.props.preferredStorageType === 'ephemeral',
      isCreateNewIfExist: false,
      customWorkspaceName: '',
    };
  }

  private handleTemporaryStorageChange(isTemporary: boolean): void {
    this.setState({ isTemporary });
  }

  private getStorageType(): che.WorkspaceStorageType {
    const { preferredStorageType } = this.props;
    const { isTemporary } = this.state;

    if (isTemporary) {
      return 'ephemeral';
    }

    return preferredStorageType === 'ephemeral' ? 'per-workspace' : preferredStorageType;
  }

  private handleCreateNewIfExistChange(isCreateNewIfExist: boolean): void {
    this.setState({ isCreateNewIfExist });
  }

  private handleWorkspaceNameChange(customWorkspaceName: string): void {
    this.setState({ customWorkspaceName });
  }

  private getPoliciesCreate(): string {
    const { isCreateNewIfExist } = this.state;

    return isCreateNewIfExist ? 'perclick' : 'peruser';
  }

  private async handleSampleCardClick(metadata: DevfileRegistryMetadata): Promise<void> {
    const { editorDefinition, editorImage, customEditorName, aiProviders } = this.props;

    // Handle SSH URLs (git@...) and HTTP(S) URLs differently
    let factoryUrl: string;
    const extractedParams: { [key: string]: string } = {};

    if (FactoryLocationAdapter.isSshLocation(metadata.links.v2)) {
      // SSH URLs should be used as-is
      factoryUrl = metadata.links.v2;
    } else {
      // HTTP(S) URLs need to be parsed and encoded properly
      const url = new URL(metadata.links.v2);
      const searchParams = new URLSearchParams(url.search);

      // Extract factory attrs from the URL so they are not double-encoded
      for (const attr of PROPAGATE_FACTORY_ATTRS) {
        if (attr === FACTORY_URL_ATTR) {
          continue;
        }
        const value = searchParams.get(attr);
        if (value !== null) {
          extractedParams[attr] = value;
          searchParams.delete(attr);
        }
      }

      // Extract devfilePath aliases and convert to override.devfileFilename
      const devfilePath = ['devfilePath', 'devfilepath', 'df']
        .map(param => {
          const value = searchParams.get(param);
          searchParams.delete(param);
          return value;
        })
        .find(value => value !== null && value !== '');
      if (devfilePath) {
        extractedParams[OVERRIDE_ATTR_PREFIX + 'devfileFilename'] = devfilePath;
      }

      // Extract any remaining override.* params
      for (const [key, value] of [...searchParams.entries()]) {
        if (key.startsWith(OVERRIDE_ATTR_PREFIX)) {
          extractedParams[key] = value;
          searchParams.delete(key);
        }
      }

      let urlStr = `${url.origin}${url.pathname}`;
      const remainingSearch = searchParams.toString();
      if (remainingSearch) {
        urlStr += encodeURIComponent('?' + remainingSearch);
      }
      factoryUrl = urlStr;
    }

    // Extracted URL params go first; explicit settings below override them
    const factoryParams: { [key: string]: string } = {
      [FACTORY_URL_ATTR]: factoryUrl,
      ...extractedParams,
    };

    // a custom editor carries its own definition, so it must not fall back to
    // the cluster default; it reaches the workspace through 'che-editor' the
    // same way an editor defined in the repository does
    const _editorDefinition =
      customEditorName === undefined
        ? editorDefinition || this.props.defaultEditorId
        : editorDefinition;
    if (_editorDefinition) {
      factoryParams[EDITOR_ATTR] = _editorDefinition;

      // the name labels the custom definition, so it only travels together
      // with it; without one the workspace runs the default editor and must
      // not be labelled as something else
      if (customEditorName !== undefined && editorDefinition !== undefined) {
        factoryParams[EDITOR_NAME_ATTR] = customEditorName;
      }

      const prebuiltDevWorkspace = metadata.links.devWorkspaces?.[_editorDefinition];
      if (prebuiltDevWorkspace !== undefined) {
        factoryParams[DEV_WORKSPACE_ATTR] = prebuiltDevWorkspace;
      }
    }

    if (editorImage !== undefined) {
      factoryParams[EDITOR_IMAGE_ATTR] = editorImage;
    }

    if (aiProviders !== undefined && aiProviders.length > 0) {
      factoryParams[AI_PROVIDER_ATTR] = aiProviders.join(',');
    }

    const isEmptyWorkspace = metadata.tags?.some(tag => tag.toLowerCase() === 'empty') === true;
    const policiesCreate = isEmptyWorkspace ? 'perclick' : this.getPoliciesCreate();
    factoryParams[POLICIES_CREATE_ATTR] = policiesCreate;

    factoryParams[STORAGE_TYPE_ATTR] = this.getStorageType();

    if (this.state.customWorkspaceName) {
      factoryParams[NAME_ATTR] = this.state.customWorkspaceName;
    }

    const factoryLink = `${window.location.origin}/dashboard/#${ROUTE.FACTORY_LOADER}?${new URLSearchParams(factoryParams).toString()}`;

    window.open(factoryLink, '_blank');
  }

  public render(): React.ReactElement {
    const { metadataFiltered, presetFilter } = this.props;
    const callbacks: { reset?: () => void } = {};

    return (
      <Panel>
        <PanelHeader>
          <Title headingLevel="h3">Select a Sample</Title>
          <Content>
            <Content component="small">Select a sample to create your first workspace.</Content>
          </Content>
        </PanelHeader>
        <PanelMain>
          <PanelMainBody>
            <SamplesListToolbar
              presetFilter={presetFilter}
              isTemporary={this.state.isTemporary}
              onTemporaryStorageChange={isTemporary =>
                this.handleTemporaryStorageChange(isTemporary)
              }
              onCreateNewIfExistChange={isCreateNewIfExist =>
                this.handleCreateNewIfExistChange(isCreateNewIfExist)
              }
              onWorkspaceNameChange={customWorkspaceName =>
                this.handleWorkspaceNameChange(customWorkspaceName)
              }
              callbacks={callbacks}
            />
          </PanelMainBody>
          <PanelMainBody>
            <SamplesListGallery
              metadataFiltered={metadataFiltered}
              onCardClick={async metadata => {
                await this.handleSampleCardClick(metadata);
                callbacks.reset?.();
              }}
            />
          </PanelMainBody>
        </PanelMain>
      </Panel>
    );
  }
}

const mapStateToProps = (state: RootState) => ({
  metadataFiltered: selectMetadataFiltered(state),
  preferredStorageType: selectPvcStrategy(state),
  defaultEditorId: selectDefaultEditor(state),
});

const connector = connect(mapStateToProps);
type MappedProps = ConnectedProps<typeof connector>;
export default connector(SamplesList);
