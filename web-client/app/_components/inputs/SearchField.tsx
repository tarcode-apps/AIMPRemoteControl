'use client';

import CloseIcon from '@iconify-icons/material-symbols/close';
import SearchIcon from '@iconify-icons/material-symbols/search';
import clsx from 'clsx';
import type { KeyboardEvent, ReactNode, Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '../buttons';
import { Icon } from '../icons';
import { ariaKeyShortcuts, shortcuts, useHasKeyboard, type Shortcut } from '../keys';
import styles from './SearchField.module.scss';

export type SearchFieldProps = {
    value: string;
    onChange(value: string): void;
    onClose?(): void;
    // Escape in the empty field, after `onClose`: for the owner to take the focus back.
    onEscape?(): void;
    // Ahead of the field's own keys, which a key prevented does not reach.
    onKeyDown?(event: KeyboardEvent<HTMLInputElement>): void;
    autoFocus?: boolean;
    placeholder?: string;
    className?: string;
    // Buttons at the end of the field while it is empty; text puts the one that
    // clears it in their place.
    actions?: ReactNode;
    // The key that brings the focus here, shown in the empty field until it has
    // it, and in the field's tooltip.
    shortcut?: Shortcut;
    inputRef?: Ref<HTMLInputElement>;
};

export function SearchField({
    value,
    onChange,
    onClose,
    onEscape,
    onKeyDown,
    autoFocus,
    placeholder,
    className,
    actions,
    shortcut,
    inputRef,
}: SearchFieldProps) {
    const { t } = useTranslation();
    const keyboard = useHasKeyboard();
    const name = placeholder ?? t('playlist.searchPlaceholder');
    const clear = () => {
        onChange('');
        onClose?.();
    };

    return (
        <label
            className={clsx(styles.field, className)}
            title={shortcut && keyboard ? `${name} (${shortcut.label})` : undefined}
        >
            <Icon className={styles.icon} icon={SearchIcon} />
            <input
                ref={inputRef}
                type="search"
                className={styles.input}
                value={value}
                placeholder={name}
                // Named here, or the label's tooltip would name it, the key included.
                aria-label={name}
                autoFocus={autoFocus}
                enterKeyHint="search"
                aria-keyshortcuts={shortcut && ariaKeyShortcuts(shortcut)}
                onChange={event => onChange(event.target.value)}
                // Escape undoes the last thing: the text, then the field. The key is
                // spent on either, so that nothing else closes by it.
                onKeyDown={event => {
                    onKeyDown?.(event);
                    if (event.defaultPrevented || event.key !== 'Escape') return;
                    if (!value && !onClose && !onEscape) return;
                    event.preventDefault();
                    if (value) onChange('');
                    else {
                        onClose?.();
                        onEscape?.();
                    }
                }}
            />
            {value || onClose ? (
                <IconButton
                    title={t('playlist.closeSearch')}
                    shortcut={shortcuts.close}
                    className={styles.clear}
                    onClick={clear}
                >
                    <Icon icon={CloseIcon} />
                </IconButton>
            ) : (
                <>
                    {shortcut && keyboard && (
                        <kbd className={styles.shortcut} aria-hidden>
                            {shortcut.label}
                        </kbd>
                    )}
                    {actions}
                </>
            )}
        </label>
    );
}
