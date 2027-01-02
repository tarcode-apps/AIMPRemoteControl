'use client';

import { useFocusReturn } from '@/app/_hooks/useFocusReturn';
import { useFallbackKey } from '@/app/_hooks/useGlobalKey';
import { useMediaQuery } from '@/app/_hooks/useMediaQuery';
import { useNavigation } from '@/app/_state/Navigation';
import { useScreenKey } from '@/app/_state/useScreenKey';
import { media } from '@/app/_styles/media';
import { focusInReach } from '@/app/_utils/focusInReach';
import ChecklistIcon from '@iconify-icons/material-symbols/checklist';
import DeselectIcon from '@iconify-icons/material-symbols/deselect';
import ManageSearchIcon from '@iconify-icons/material-symbols/manage-search';
import MoreHorizIcon from '@iconify-icons/material-symbols/more-horiz';
import SearchIcon from '@iconify-icons/material-symbols/search';
import SelectAllIcon from '@iconify-icons/material-symbols/select-all';
import clsx from 'clsx';
import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ToolbarButton } from '../buttons';
import { Icon } from '../icons';
import { SearchField } from '../inputs';
import { isMenuKey, matchesShortcut, openMenuByKey, shortcuts } from '../keys';
import { Menu, type MenuEntry } from '../menus';
import type { ListModeValue } from './ListMode';
import styles from './ListToolbar.module.scss';
import { useExtendedSearch } from './useExtendedSearch';

export type ListToolbarProps = {
    mode: ListModeValue;
    searchPlaceholder: string;
    // The first three slots while nothing is going on; the search and the menu
    // follow them.
    idle: ReactNode;
    moreActions: MenuEntry[];
    selectedActions: MenuEntry[];
    // Replaces everything while sorting.
    sorting?: ReactNode;
    // A search that is not a mode of the list: the field shows it when docked, and
    // a phone has it in the app bar, so the toolbar's own search button is left out.
    externalSearch?: { value: string; onChange(value: string): void };
};

// The toolbar of a list: fixed slots, so a button that replaces another in a
// different mode stays put, and the selection's buttons the same for every list.
export function ListToolbar({
    mode,
    searchPlaceholder,
    idle,
    moreActions,
    selectedActions,
    sorting,
    externalSearch,
}: ListToolbarProps) {
    const { t } = useTranslation();
    const docked = useMediaQuery(media.drawerDocked);

    // The slash puts the focus in the search: the field here when docked, else
    // the one in the app bar, which a list's own search opens first and which
    // takes the focus as it comes. Escape on the emptied field sends it back
    // where it came from; on a phone that is when the search closes, the field
    // going with it.
    const focus = useFocusReturn();
    const input = mode.searchInput;
    const searchable = mode.mode === null || mode.mode === 'search';
    useScreenKey(
        event => searchable && matchesShortcut(event, shortcuts.search),
        () => {
            focus.remember();
            if (!docked && !externalSearch) mode.setQuery(mode.query ?? '');
            input.current?.focus();
        },
    );
    // Ctrl+F leads to the extended search, from a field of the screen too, and on
    // its own screen to its field, with the text there selected to type over.
    const openExtendedSearch = useExtendedSearch(mode);
    useScreenKey(
        event => matchesShortcut(event, shortcuts.extendedSearch),
        () => {
            if (!externalSearch) openExtendedSearch();
            else {
                if (document.activeElement !== input.current) focus.remember();
                input.current?.focus();
                input.current?.select();
            }
        },
        { inFields: true },
    );
    // The screen of a search is opened to type in. Its field takes the focus by
    // hand: the screen puts the toolbar in its place after it is rendered, which
    // `autoFocus` comes too early for.
    const searchScreen = externalSearch !== undefined;
    useEffect(() => {
        if (searchScreen && input.current) return focusInReach(input.current);
    }, [searchScreen, docked, input]);
    // With the checkboxes shown the rows have no menus of their own: the key that
    // asks for one opens the menu of the selection, wherever on the screen it is
    // pressed. A row that has a menu takes the key first.
    const selectionMenu = useRef<HTMLButtonElement>(null);
    const { playerUp } = useNavigation();
    useFallbackKey(
        event => !playerUp && mode.selecting && isMenuKey(event),
        event => openMenuByKey(event, selectionMenu.current),
    );
    const searchOpen = mode.query !== null;
    useEffect(() => {
        if (!docked && !searchOpen) focus.back();
    }, [docked, searchOpen, focus]);

    let buttons;
    if (mode.mode === 'sort') buttons = sorting;
    else if (mode.selecting)
        buttons = (
            <>
                <ToolbarButton
                    title={t(mode.allSelected ? 'playlist.deselectAll' : 'playlist.selectAll')}
                    shortcut={mode.allSelected ? undefined : shortcuts.selectAll}
                    onClick={mode.toggleAll}
                >
                    <Icon icon={mode.allSelected ? DeselectIcon : SelectAllIcon} />
                </ToolbarButton>
                {mode.mode === 'select' ? (
                    <ToolbarButton
                        title={t('playlist.closeSelection')}
                        shortcut={shortcuts.close}
                        className={styles.active}
                        onClick={() => mode.setMode(null)}
                    >
                        <Icon icon={ChecklistIcon} />
                    </ToolbarButton>
                ) : (
                    <span />
                )}
                {mode.mode === 'search' ? (
                    <ToolbarButton
                        title={t('search.title')}
                        shortcut={shortcuts.extendedSearch}
                        onClick={openExtendedSearch}
                    >
                        <Icon icon={ManageSearchIcon} />
                    </ToolbarButton>
                ) : (
                    <span />
                )}
                {!docked &&
                    (mode.mode === 'search' ? (
                        <ToolbarButton
                            title={t('playlist.closeSearch')}
                            className={styles.active}
                            onClick={() => mode.setQuery(null)}
                        >
                            <Icon icon={SearchIcon} />
                        </ToolbarButton>
                    ) : (
                        <span />
                    ))}
                <Menu
                    title={t('playlist.selectedActions')}
                    shortcut={mode.mode === 'select' ? shortcuts.menu : undefined}
                    buttonRef={selectionMenu}
                    icon={MoreHorizIcon}
                    Button={ToolbarButton}
                    items={selectedActions}
                />
            </>
        );
    else
        buttons = (
            <>
                {idle}
                {!docked &&
                    (externalSearch ? (
                        <span />
                    ) : (
                        <ToolbarButton
                            title={t('playlist.search')}
                            shortcut={shortcuts.search}
                            className={clsx(mode.query !== null && styles.active)}
                            onClick={() => mode.setQuery(mode.query === null ? '' : null)}
                        >
                            <Icon icon={SearchIcon} />
                        </ToolbarButton>
                    ))}
                <Menu title={t('playlist.more')} icon={MoreHorizIcon} Button={ToolbarButton} items={moreActions} />
            </>
        );

    return (
        <div className={styles.toolbar} data-testid="list-toolbar">
            {docked && (
                <SearchField
                    className={styles.search}
                    placeholder={searchPlaceholder}
                    value={externalSearch ? externalSearch.value : (mode.query ?? '')}
                    onChange={
                        externalSearch ? externalSearch.onChange : value => mode.setQuery(value === '' ? null : value)
                    }
                    onEscape={focus.back}
                    onKeyDown={mode.searchKeyDown}
                    shortcut={shortcuts.search}
                    inputRef={input}
                />
            )}
            {buttons}
        </div>
    );
}
