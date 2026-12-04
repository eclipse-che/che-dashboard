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
  Content,
  ContentVariants,
  Dropdown,
  DropdownItem,
  DropdownList,
  MenuToggle,
  MenuToggleElement,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalVariant,
  Radio,
  TextInput,
} from '@patternfly/react-core';
import { CheckIcon, EllipsisVIcon } from '@patternfly/react-icons';
import React from 'react';

import { TagLabel } from '@/components/TagLabel';
import styles from '@/pages/WorkspaceDetails/OverviewTab/Editor/SelectorModal.module.css';
import { EditorGroup, groupEditorsByName } from '@/services/helpers/editor';
import { che } from '@/services/models';

export type Props = {
  isOpen: boolean;
  currentEditorId: string | undefined;
  // the workspace runs on an editor the visibility rules keep out of `editors`
  isCurrentEditorHidden: boolean;
  editors: che.Plugin[];
  onConfirm: (editorId: string) => void;
  onClose: () => void;
};

type State = {
  selectedGroupKey: string;
  versionsByGroup: Record<string, string>;
  openDropdownId: string | null;
  filterText: string;
};

function resolveInitialState(currentEditorId: string | undefined, groups: EditorGroup[]): State {
  const versionsByGroup: Record<string, string> = {};
  if (!currentEditorId) {
    const first = groups[0];
    if (first) {
      versionsByGroup[first.key] = first.versions[0]?.version ?? '';
    }
    return {
      selectedGroupKey: first?.key ?? '',
      versionsByGroup,
      openDropdownId: null,
      filterText: '',
    };
  }
  const parts = currentEditorId.split('/');
  const version = parts[parts.length - 1];
  const key = parts.slice(0, -1).join('/');

  // The visibility rules may have dropped the current version while keeping the rest of its
  // group. Starting from a version the group no longer offers leaves the row showing that
  // version with nothing to switch to, and Save disabled because nothing has changed. Start
  // from an offered version instead, and keep the current one whenever it is still there.
  const group = groups.find(g => g.key === key);
  const fallbackVersion = group?.versions[0]?.version;
  const offersCurrentVersion = group?.versions.some(v => v.version === version) === true;
  versionsByGroup[key] =
    offersCurrentVersion || fallbackVersion === undefined ? version : fallbackVersion;

  return { selectedGroupKey: key, versionsByGroup, openDropdownId: null, filterText: '' };
}

export class EditorSelectorModal extends React.PureComponent<Props, State> {
  constructor(props: Props) {
    super(props);
    const groups = groupEditorsByName(props.editors);
    this.state = resolveInitialState(props.currentEditorId, groups);
  }

  public componentDidUpdate(prevProps: Props): void {
    if (
      prevProps.currentEditorId !== this.props.currentEditorId ||
      prevProps.editors !== this.props.editors ||
      (!prevProps.isOpen && this.props.isOpen)
    ) {
      const groups = groupEditorsByName(this.props.editors);
      this.setState(resolveInitialState(this.props.currentEditorId, groups));
    }
    // Reset filter when modal closes
    if (prevProps.isOpen && !this.props.isOpen) {
      this.setState({ filterText: '' });
    }
  }

  private get selectedEditorId(): string {
    const version = this.state.versionsByGroup[this.state.selectedGroupKey] ?? '';
    return `${this.state.selectedGroupKey}/${version}`;
  }

  private get hasChanged(): boolean {
    return this.selectedEditorId !== (this.props.currentEditorId ?? '');
  }

  // without a selected group - empty list, or a current ID with no '/' - the ID would be '/'
  private get canSave(): boolean {
    return this.state.selectedGroupKey !== '' && this.hasChanged;
  }

  private handleSelectGroup(group: EditorGroup): void {
    this.setState(prevState => ({
      selectedGroupKey: group.key,
      openDropdownId: null,
      versionsByGroup:
        prevState.versionsByGroup[group.key] !== undefined
          ? prevState.versionsByGroup
          : { ...prevState.versionsByGroup, [group.key]: group.versions[0].version },
    }));
  }

  private handleVersionSelect(
    event: React.MouseEvent | React.KeyboardEvent,
    groupKey: string,
    version: string,
  ): void {
    event.stopPropagation();
    event.preventDefault();
    this.setState(prevState => ({
      versionsByGroup: { ...prevState.versionsByGroup, [groupKey]: version },
      openDropdownId: null,
      selectedGroupKey: groupKey,
    }));
  }

  private buildVersionDropdown(group: EditorGroup): React.ReactElement | null {
    if (group.versions.length <= 1) {
      return null;
    }
    const { openDropdownId, versionsByGroup } = this.state;
    const isOpen = openDropdownId === group.key;
    const activeVersion = versionsByGroup[group.key] ?? group.versions[0].version;

    return (
      <Dropdown
        toggle={(toggleRef: React.Ref<MenuToggleElement>) => (
          <MenuToggle
            ref={toggleRef}
            variant="plain"
            style={{ padding: 0 }}
            onClick={(e: React.MouseEvent) => {
              e.stopPropagation();
              this.setState({ openDropdownId: isOpen ? null : group.key });
            }}
            isExpanded={isOpen}
            aria-label={`${group.displayName} version options`}
            icon={<EllipsisVIcon />}
          />
        )}
        isOpen={isOpen}
        onOpenChange={open => this.setState({ openDropdownId: open ? group.key : null })}
        popperProps={{ appendTo: 'inline', position: 'right' }}
      >
        <DropdownList>
          {isOpen
            ? group.versions.map(v => (
                <DropdownItem
                  key={v.version}
                  onClick={event => this.handleVersionSelect(event, group.key, v.version)}
                  aria-checked={v.version === activeVersion}
                  icon={v.version === activeVersion ? <CheckIcon /> : undefined}
                >
                  {v.version}
                </DropdownItem>
              ))
            : null}
        </DropdownList>
      </Dropdown>
    );
  }

  public render(): React.ReactNode {
    const { isOpen, currentEditorId, isCurrentEditorHidden, editors, onConfirm, onClose } =
      this.props;
    const { selectedGroupKey, versionsByGroup, filterText } = this.state;

    const groups = groupEditorsByName(editors);

    const currentGroupKey = currentEditorId
      ? currentEditorId.split('/').slice(0, -1).join('/')
      : undefined;
    // a hidden editor is missing from the groups too, but it is not a custom one
    const isCustomEditor =
      currentGroupKey !== undefined &&
      !isCurrentEditorHidden &&
      !groups.some(g => g.key === currentGroupKey);

    const lowerFilter = filterText.toLowerCase();
    const filteredGroups = filterText
      ? groups.filter(
          g =>
            g.displayName.toLowerCase().includes(lowerFilter) ||
            g.versions.some(
              v =>
                v.version.toLowerCase().includes(lowerFilter) ||
                (v.description ?? '').toLowerCase().includes(lowerFilter),
            ),
        )
      : groups;

    return (
      <Modal
        variant={ModalVariant.small}
        isOpen={isOpen}
        onClose={onClose}
        elementToFocus="[data-pf-initial-focus]"
      >
        <ModalHeader title="Change Editor" />
        <ModalBody>
          <div data-pf-initial-focus tabIndex={-1} style={{ outline: 'none' }}>
            {groups.length === 0 ? (
              <Content component="p">No editors are available.</Content>
            ) : (
              <>
                <div className={styles.editorSelectHeader}>
                  <Content component={ContentVariants.h6} style={{ marginBottom: 0 }}>
                    Select editor
                  </Content>
                  <TextInput
                    type="search"
                    placeholder="Filter by"
                    value={filterText}
                    onChange={(_event, value) => this.setState({ filterText: value })}
                    aria-label="Filter editors by"
                    className={styles.filterInput}
                  />
                </div>
                <div className={styles.editorList}>
                  {isCustomEditor && (
                    <div className={styles.customEditorRow}>
                      <span>{currentEditorId}</span>
                      <TagLabel type="tag" text="custom" />
                    </div>
                  )}
                  {filteredGroups.length === 0 ? (
                    <Content component="p">No editors match the filter.</Content>
                  ) : (
                    filteredGroups.map(group => {
                      const isGroupSelected = selectedGroupKey === group.key;
                      const activeVersion = versionsByGroup[group.key] ?? group.versions[0].version;
                      const versionDropdown = this.buildVersionDropdown(group);

                      const radioLabel = (
                        <span className={styles.radioLabel}>
                          <span>{group.displayName}</span>
                          <TagLabel type="version" text={activeVersion} />
                          {versionDropdown}
                        </span>
                      );

                      return (
                        <Radio
                          key={group.key}
                          label={radioLabel}
                          id={`editor-${group.key.replace(/\//g, '-')}`}
                          name="editor-selector"
                          isChecked={isGroupSelected}
                          onChange={() => this.handleSelectGroup(group)}
                          value={group.key}
                        />
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button
            key="confirm"
            variant="primary"
            isDisabled={!this.canSave}
            onClick={() => onConfirm(this.selectedEditorId)}
          >
            Save
          </Button>
          <Button key="cancel" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        </ModalFooter>
      </Modal>
    );
  }
}
