'use client';

import type { MacroCategory } from '@/app/_api/types';
import { useMediaQuery } from '@/app/_hooks/useMediaQuery';
import { media } from '@/app/_styles/media';
import ArrowDropDownIcon from '@iconify-icons/material-symbols/arrow-drop-down';
import InfoIcon from '@iconify-icons/material-symbols/info';
import clsx from 'clsx';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Menu } from '../menus';
import styles from './TemplateField.module.scss';

export type TemplateFieldProps = {
    // What the field is of, for a field without a visible label.
    label: string;
    value: string;
    onChange(value: string): void;
    // The macros a template may use, by the categories of the player's menu.
    macros: readonly MacroCategory[];
    // Ready templates to take in place of the text, such as those of the player's options.
    templates?: { title: string; items: readonly string[] };
    disabled?: boolean;
    placeholder?: string;
    autoFocus?: boolean;
    className?: string;
};

// The player's own menu of macros, each category a submenu; the chosen macro
// goes into the text.
function MacroMenu({
    macros,
    disabled,
    onInsert,
}: Pick<TemplateFieldProps, 'macros' | 'disabled'> & { onInsert(macro: string): void }) {
    const { t } = useTranslation();
    // The player writes a description to follow the macro on its line, " - album". A
    // phone's menu puts it on a line of its own, where the dash or comma that joins
    // the two has nothing to join.
    const beside = useMediaQuery(media.drawerDocked);
    const describe = (description: string) => {
        if (!description) return undefined;
        if (!beside) return description.replace(/^\s*[-,]?\s*/, '');
        // Not every description brings the space that parts it from the macro.
        return /^[\s,]/.test(description) ? description : ` ${description}`;
    };
    return (
        <Menu
            title={t('templates.macros')}
            icon={InfoIcon}
            buttonClassName={clsx(styles.button, styles.last)}
            placement="below"
            disabled={disabled || macros.length === 0}
            items={macros.map(listed => ({
                // The player's name of it, in its language; its number where the language has none.
                label: listed.title || String(listed.category),
                items: listed.macros.map(macro => ({
                    label: macro.text,
                    detail: describe(macro.description),
                    onSelect: () => onInsert(macro.text),
                })),
            }))}
        />
    );
}

// A template of the player's, such as the one a playlist is grouped by.
export function TemplateField({
    label,
    value,
    onChange,
    macros,
    templates,
    disabled,
    placeholder,
    autoFocus,
    className,
}: TemplateFieldProps) {
    const input = useRef<HTMLInputElement>(null);

    // Over the selection, or where the caret was when the field lost the focus to the menu.
    const insert = (macro: string) => {
        const field = input.current;
        if (!field) return;
        const start = field.selectionStart ?? value.length;
        const end = field.selectionEnd ?? start;
        onChange(value.slice(0, start) + macro + value.slice(end));
        const caret = start + macro.length;
        requestAnimationFrame(() => {
            field.focus();
            field.setSelectionRange(caret, caret);
        });
    };

    return (
        <div className={clsx(styles.field, disabled && styles.disabled, className)}>
            <input
                ref={input}
                type="text"
                className={styles.input}
                value={value}
                disabled={disabled}
                placeholder={placeholder}
                aria-label={label}
                autoFocus={autoFocus}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                onChange={event => onChange(event.target.value)}
            />
            {templates && (
                <Menu
                    title={templates.title}
                    icon={ArrowDropDownIcon}
                    buttonClassName={styles.button}
                    placement="below"
                    disabled={disabled || templates.items.length === 0}
                    items={templates.items.map(text => ({ label: text, onSelect: () => onChange(text) }))}
                />
            )}
            <MacroMenu macros={macros} disabled={disabled} onInsert={insert} />
        </div>
    );
}
