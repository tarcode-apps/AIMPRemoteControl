'use client';

import { useBackGesture } from '@/app/_hooks/useBackGesture';
import { useMediaQuery } from '@/app/_hooks/useMediaQuery';
import { media } from '@/app/_styles/media';
import { anchorName } from '@/app/_utils/anchorName';
import ArrowBackIcon from '@iconify-icons/material-symbols/arrow-back';
import ChevronRightIcon from '@iconify-icons/material-symbols/chevron-right';
import RadioButtonCheckedIcon from '@iconify-icons/material-symbols/radio-button-checked';
import RadioButtonUncheckedIcon from '@iconify-icons/material-symbols/radio-button-unchecked';
import clsx from 'clsx';
import {
    useEffect,
    useId,
    useRef,
    useState,
    type ComponentType,
    type CSSProperties,
    type KeyboardEvent,
    type Ref,
    type ToggleEvent,
} from 'react';
import { flushSync } from 'react-dom';
import { IconButton, type IconButtonProps } from '../buttons';
import { Icon, type IconSvg } from '../icons';
import { ariaKeyShortcuts, useHasKeyboard, type Shortcut } from '../keys';
import styles from './Menu.module.scss';

export type MenuItem = {
    label: string;
    // Said after the label in a paler colour, the label standing out before it.
    detail?: string;
    icon?: IconSvg;
    // One of several of which one is chosen: the mark of a radio stands for its icon, set or not.
    checked?: boolean;
    // The key that does the same where the menu is, shown where there is a keyboard.
    shortcut?: Shortcut;
    disabled?: boolean;
    onSelect(): void;
};

// An item that opens a menu of its own: beside it where there is room for
// two, in place of the menu's items on a phone.
export type Submenu = {
    label: string;
    icon?: IconSvg;
    disabled?: boolean;
    items: MenuItem[];
    // On a phone its items stand where the menu's own were, in a menu as wide: for
    // a few short ones. Without it they take the whole screen.
    inPlace?: boolean;
};

// A line between the items around it.
export const menuSeparator = 'separator';

export type MenuEntry = MenuItem | Submenu | typeof menuSeparator;

const isSubmenu = (entry: MenuItem | Submenu): entry is Submenu => 'items' in entry;

const roleOf = (item: MenuItem) =>
    item.checked === undefined
        ? ({ role: 'menuitem' } as const)
        : ({ role: 'menuitemradio', 'aria-checked': item.checked } as const);
const enabledItems = '[role^=menuitem]:enabled';

// The items of a menu itself, without those of the submenus inside it.
const ownItems = (menu: HTMLElement) =>
    [...menu.querySelectorAll<HTMLButtonElement>(enabledItems)].filter(item => item.closest('[role=menu]') === menu);

// The arrow keys, Home and End walk the items of one menu; true when the key was one of them.
function walkItems(event: KeyboardEvent<HTMLElement>, menu: HTMLElement) {
    const enabled = ownItems(menu);
    const current = enabled.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (index: number) => enabled.at(index % enabled.length)?.focus();
    switch (event.key) {
        case 'ArrowDown':
            focus(current + 1);
            break;
        case 'ArrowUp':
            focus(current - 1 + enabled.length);
            break;
        case 'Home':
            focus(0);
            break;
        case 'End':
            focus(-1);
            break;
        default:
            return false;
    }
    event.preventDefault();
    return true;
}

function ItemContent({ item }: { item: MenuItem }) {
    const keyboard = useHasKeyboard();
    return (
        <>
            {item.checked === undefined ? (
                item.icon && <Icon icon={item.icon} />
            ) : (
                <Icon
                    className={clsx(styles.radio, item.checked && styles.checked)}
                    icon={item.checked ? RadioButtonCheckedIcon : RadioButtonUncheckedIcon}
                />
            )}
            <span>
                <span className={clsx(item.detail && styles.name)}>{item.label}</span>
                {item.detail && <span className={styles.detail}>{item.detail}</span>}
            </span>
            {item.shortcut && keyboard && (
                <kbd className={styles.shortcut} aria-hidden>
                    {item.shortcut.label}
                </kbd>
            )}
        </>
    );
}

// A submenu beside its item: a popover of its own inside the menu's, so that the
// menu stays open under it and the browser finds it a side with room.
function SubmenuItem({
    entry,
    onPick,
    onLeave,
}: {
    entry: Submenu;
    onPick(item: MenuItem): void;
    // Tab leaves the whole menu.
    onLeave(): void;
}) {
    const id = useId();
    const anchor = anchorName('submenu', id);
    const button = useRef<HTMLButtonElement>(null);
    const submenu = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    // Opened by a key or a click it takes the focus; under a passing pointer it does not.
    const takesFocus = useRef(false);
    const show = (focus: boolean) => {
        takesFocus.current = focus;
        if (submenu.current?.matches(':popover-open'))
            submenu.current.querySelector<HTMLButtonElement>(enabledItems)?.focus();
        else submenu.current?.showPopover();
    };
    const back = () => {
        submenu.current?.hidePopover();
        button.current?.focus();
    };

    return (
        <>
            <button
                ref={button}
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={open}
                className={clsx(styles.item, styles.parent, open && styles.open)}
                style={{ anchorName: anchor } as CSSProperties}
                data-pressable
                disabled={entry.disabled}
                onClick={() => show(true)}
                onPointerEnter={event => event.pointerType === 'mouse' && !open && !entry.disabled && show(false)}
                onKeyDown={event => {
                    if (event.key !== 'ArrowRight') return;
                    event.preventDefault();
                    show(true);
                }}
            >
                {entry.icon && <Icon icon={entry.icon} />}
                <span className={styles.parentLabel}>{entry.label}</span>
                <Icon icon={ChevronRightIcon} />
            </button>
            <div
                ref={submenu}
                popover="auto"
                role="menu"
                aria-label={entry.label}
                className={clsx(styles.menu, styles.submenu)}
                style={{ positionAnchor: anchor } as CSSProperties}
                onToggle={event => {
                    const opened = event.newState === 'open';
                    setOpen(opened);
                    if (opened && takesFocus.current)
                        event.currentTarget.querySelector<HTMLButtonElement>(enabledItems)?.focus();
                }}
                // The keys pressed in it are its own, not the menu's under it.
                onKeyDown={event => {
                    event.stopPropagation();
                    if (walkItems(event, event.currentTarget)) return;
                    if (event.key === 'ArrowLeft') {
                        event.preventDefault();
                        back();
                    } else if (event.key === 'Tab') onLeave();
                }}
            >
                <div className={styles.scroller} data-menu-scroller>
                    {entry.items.map(item => (
                        <button
                            key={item.label}
                            type="button"
                            {...roleOf(item)}
                            className={styles.item}
                            data-pressable
                            disabled={item.disabled}
                            aria-keyshortcuts={item.shortcut && ariaKeyShortcuts(item.shortcut)}
                            onClick={() => onPick(item)}
                        >
                            <ItemContent item={item} />
                        </button>
                    ))}
                </div>
            </div>
        </>
    );
}

export type MenuPopoverProps = {
    id: string;
    // The CSS anchor name of the element the menu opens at.
    anchor?: string;
    items: MenuEntry[];
    // A line above the items, telling what they act on.
    heading?: string;
    // Where the menu opens first: above its button, as at the bottom of a screen, or
    // below it, as in the title of a dialog.
    placement?: 'above' | 'below';
    onOpen?(): void;
    onClose?(): void;
};

// The click that follows the press that closed a menu goes to nobody. A touch
// delivers it after the menu is gone, and a swipe delivers none, so this
// outlives the menu, until the next press.
function dropNextClick() {
    const controller = new AbortController();
    const { signal } = controller;
    window.addEventListener(
        'click',
        event => {
            event.stopPropagation();
            event.preventDefault();
            controller.abort();
        },
        { capture: true, signal },
    );
    window.addEventListener('pointerdown', () => controller.abort(), { capture: true, signal });
}

// The popover of a menu, shown by any button with `popoverTarget={id}`.
export function MenuPopover({ id, anchor, items, heading, placement = 'above', onOpen, onClose }: MenuPopoverProps) {
    const ref = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    // Room for a submenu beside the menu, as the main screen has it for its columns;
    // without it the items of a submenu take the menu's place.
    const beside = useMediaQuery(media.drawerDocked);
    // With the width the menu had, where the items of the submenu keep to its place.
    const [entered, setEntered] = useState<{ submenu: Submenu; width?: number } | null>(null);
    const back = useBackGesture(open, () => ref.current?.hidePopover());
    // The items of a submenu are a level of their own to the back gesture, which
    // leaves them for the menu's own before it closes the menu.
    const level = useBackGesture(entered !== null, () => setEntered(null));
    // The level is left first, so that the menu's entry is the one taken back after it.
    const pick = (item: MenuItem) =>
        entered ? level.dismiss(() => back.dismiss(item.onSelect)) : back.dismiss(item.onSelect);

    // While it is open the menu has the pointer to itself. A press outside only
    // closes it, as it ends: the press and its click would otherwise reach
    // whatever is underneath, such as a row that plays its track, or the
    // player's sheet, which a pull would move; the menu lies in them, so a press
    // on the menu itself would reach them too. The browser's own dismissal
    // leaves a press that moved, a swipe, alone. Nothing under the menu scrolls
    // either: a finger or a wheel scrolls the menu, where it has more than fits.
    // Escape closes the menu and nothing else, such as the player's sheet. The
    // menu's own buttons are left alone, so that they keep working.
    useEffect(() => {
        const menu = ref.current;
        if (!open || !menu) return;
        let dismissing = false;
        const inMenu = (target: EventTarget | null) => target instanceof Node && menu.contains(target);
        const onOpener = (target: EventTarget | null) =>
            target instanceof Element && !!target.closest(`[popovertarget="${CSS.escape(id)}"]`);
        const onPointerDown = (event: PointerEvent) => {
            dismissing = false;
            if (onOpener(event.target)) return;
            dismissing = !inMenu(event.target);
            event.stopPropagation();
        };
        const onPointerEnd = () => {
            if (!dismissing) return;
            dismissing = false;
            dropNextClick();
            if (menu.matches(':popover-open')) menu.hidePopover();
        };
        const onScroll = (event: TouchEvent | WheelEvent) => {
            // What scrolls under the finger: the items of the menu, or of a submenu.
            const scrolled = event.target instanceof Element ? event.target.closest('[data-menu-scroller]') : null;
            const scrollsMenu = scrolled !== null && inMenu(scrolled) && scrolled.scrollHeight > scrolled.clientHeight;
            if (!scrollsMenu && event.cancelable) event.preventDefault();
        };
        const onKeyDown = (event: globalThis.KeyboardEvent) => {
            if (event.key === 'Escape') event.stopPropagation();
        };
        const taking = { capture: true, passive: false };
        window.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('pointerdown', onPointerDown, true);
        window.addEventListener('pointerup', onPointerEnd, true);
        window.addEventListener('pointercancel', onPointerEnd, true);
        window.addEventListener('touchmove', onScroll, taking);
        window.addEventListener('wheel', onScroll, taking);
        return () => {
            window.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('pointerdown', onPointerDown, true);
            window.removeEventListener('pointerup', onPointerEnd, true);
            window.removeEventListener('pointercancel', onPointerEnd, true);
            window.removeEventListener('touchmove', onScroll, taking);
            window.removeEventListener('wheel', onScroll, taking);
        };
    }, [open, id]);

    // The items are always mounted, so autoFocus would not fire when the popover opens.
    const onToggle = (event: ToggleEvent<HTMLDivElement>) => {
        const opened = event.newState === 'open';
        setOpen(opened);
        if (opened) {
            event.currentTarget.querySelector<HTMLButtonElement>(enabledItems)?.focus();
            onOpen?.();
        } else {
            setEntered(null);
            onClose?.();
        }
    };

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        // The keys pressed in the menu are its own: it lies in the list it was opened
        // from, whose cursor the arrows would move, and whose keys would act.
        event.stopPropagation();
        if (!walkItems(event, event.currentTarget) && event.key === 'Tab') event.currentTarget.hidePopover();
    };

    // The items change places with those of a submenu, shown from their start: the
    // first of the new ones takes the focus, not the way back above them.
    const enter = (submenu: Submenu | null) => {
        const menu = ref.current;
        if (!menu) return;
        const width = submenu?.inPlace ? menu.offsetWidth : undefined;
        flushSync(() => setEntered(submenu && { submenu, width }));
        menu.querySelector('[data-menu-scroller]')?.scrollTo({ top: 0 });
        ownItems(menu)
            .find(item => !item.hasAttribute('data-menu-back'))
            ?.focus();
    };
    // A submenu open beside the menu closes when the pointer goes on to another item.
    const closeSubmenus = () =>
        ref.current?.querySelectorAll<HTMLElement>('[popover]:popover-open').forEach(shown => shown.hidePopover());
    const shown: MenuEntry[] = entered ? entered.submenu.items : items;

    return (
        <div
            ref={ref}
            id={id}
            popover="auto"
            role="menu"
            className={clsx(
                styles.menu,
                placement === 'below' && styles.below,
                entered && (entered.submenu.inPlace ? styles.inPlace : styles.entered),
            )}
            style={{ positionAnchor: anchor, minWidth: entered?.width } as CSSProperties}
            onKeyDown={onKeyDown}
            onToggle={onToggle}
            // The browser's own menu has no place over this one.
            onContextMenu={event => event.preventDefault()}
        >
            <div className={styles.scroller} data-menu-scroller>
                {heading && !entered && <p className={styles.heading}>{heading}</p>}
                {entered && (
                    <div className={styles.backBar}>
                        <button
                            type="button"
                            role="menuitem"
                            className={clsx(styles.item, styles.back)}
                            data-pressable
                            data-menu-back
                            onClick={() => enter(null)}
                        >
                            <Icon icon={ArrowBackIcon} />
                            <span>{entered.submenu.label}</span>
                        </button>
                        <hr role="separator" className={styles.separator} />
                    </div>
                )}
                {shown.map((item, index) =>
                    item === menuSeparator ? (
                        <hr key={index} role="separator" className={styles.separator} />
                    ) : isSubmenu(item) ? (
                        beside ? (
                            <SubmenuItem
                                key={item.label}
                                entry={item}
                                onPick={picked => back.dismiss(picked.onSelect)}
                                onLeave={() => ref.current?.hidePopover()}
                            />
                        ) : (
                            <button
                                key={item.label}
                                type="button"
                                role="menuitem"
                                className={clsx(styles.item, styles.parent)}
                                data-pressable
                                disabled={item.disabled}
                                onClick={() => enter(item)}
                            >
                                {item.icon && <Icon icon={item.icon} />}
                                <span className={styles.parentLabel}>{item.label}</span>
                                <Icon icon={ChevronRightIcon} />
                            </button>
                        )
                    ) : (
                        <button
                            key={item.label}
                            // A menu may lie in a form, such as a dialog's, which its items must not submit.
                            type="button"
                            {...roleOf(item)}
                            className={styles.item}
                            data-pressable
                            disabled={item.disabled}
                            aria-keyshortcuts={item.shortcut && ariaKeyShortcuts(item.shortcut)}
                            // Hidden by hand before the action: an action that re-renders the
                            // items takes the clicked button out of the DOM before a declarative
                            // hide could run. The action waits for the menu's history entry to
                            // go, see useBackGesture.
                            onClick={() => pick(item)}
                            onPointerEnter={event => event.pointerType === 'mouse' && closeSubmenus()}
                        >
                            <ItemContent item={item} />
                        </button>
                    ),
                )}
            </div>
        </div>
    );
}

export type MenuProps = {
    title: string;
    icon: IconSvg;
    items: MenuEntry[];
    // The key that opens the menu, told in the title of its button.
    shortcut?: Shortcut;
    // The button, for whoever presses it for that key.
    buttonRef?: Ref<HTMLButtonElement>;
    disabled?: boolean;
    className?: string;
    buttonClassName?: string;
    Button?: ComponentType<IconButtonProps>;
    placement?: MenuPopoverProps['placement'];
};

export function Menu({
    title,
    icon,
    items,
    shortcut,
    buttonRef,
    disabled,
    className,
    buttonClassName,
    Button = IconButton,
    placement,
}: MenuProps) {
    const id = useId();
    const anchor = anchorName('menu', id);
    const [open, setOpen] = useState(false);

    return (
        <div className={className}>
            <Button
                ref={buttonRef}
                title={title}
                shortcut={shortcut}
                className={buttonClassName}
                disabled={disabled}
                aria-haspopup="menu"
                aria-expanded={open}
                popoverTarget={id}
                style={{ anchorName: anchor } as CSSProperties}
            >
                <Icon icon={icon} />
            </Button>
            <MenuPopover
                id={id}
                anchor={anchor}
                items={items}
                placement={placement}
                onOpen={() => setOpen(true)}
                onClose={() => setOpen(false)}
            />
        </div>
    );
}
