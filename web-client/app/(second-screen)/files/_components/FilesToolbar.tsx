'use client';

import { ToolbarButton } from '@/app/_components/buttons';
import { Icon } from '@/app/_components/icons';
import toolbarStyles from '@/app/_components/lists/ListToolbar.module.scss';
import { Menu } from '@/app/_components/menus';
import CheckIcon from '@iconify-icons/material-symbols/check';
import DeselectIcon from '@iconify-icons/material-symbols/deselect';
import MoreHorizIcon from '@iconify-icons/material-symbols/more-horiz';
import SelectAllIcon from '@iconify-icons/material-symbols/select-all';
import SortIcon from '@iconify-icons/material-symbols/sort';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFilesMode } from './FilesMode';
import { FilesSortDialog } from './FilesSortDialog';

// The same five slots as a list's toolbar.
export function FilesToolbar() {
    const { t } = useTranslation();
    const mode = useFilesMode();
    const [sortDialog, setSortDialog] = useState(false);
    const entries = mode.folders.length + mode.files.length;

    return (
        <div className={toolbarStyles.toolbar}>
            <ToolbarButton
                title={t(mode.allSelected ? 'playlist.deselectAll' : 'playlist.selectAll')}
                disabled={entries === 0}
                onClick={() => mode.setAllSelected(!mode.allSelected)}
            >
                <Icon icon={mode.allSelected ? DeselectIcon : SelectAllIcon} />
            </ToolbarButton>
            <span />
            <span />
            <ToolbarButton
                title={mode.selected.size ? t('files.addSelected', { count: mode.selected.size }) : t('files.leave')}
                disabled={mode.adding}
                onClick={mode.selected.size ? mode.addSelected : mode.leave}
            >
                <Icon icon={CheckIcon} />
            </ToolbarButton>
            <Menu
                title={t('playlist.more')}
                icon={MoreHorizIcon}
                Button={ToolbarButton}
                items={[
                    {
                        label: t('playlist.sortBy'),
                        icon: SortIcon,
                        disabled: mode.path === '',
                        onSelect: () => setSortDialog(true),
                    },
                ]}
            />
            {sortDialog && (
                <FilesSortDialog sort={mode.sort} onClose={() => setSortDialog(false)} onSubmit={mode.setSort} />
            )}
        </div>
    );
}
