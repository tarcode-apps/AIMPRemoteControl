'use client';

import { useBackGesture } from '@/app/_hooks/useBackGesture';
import { anchorName } from '@/app/_utils/anchorName';
import clsx from 'clsx';
import {
    useEffect,
    useId,
    useRef,
    useState,
    type ComponentType,
    type CSSProperties,
    type KeyboardEvent,
    type ToggleEvent,
} from 'react';
import { IconButton, type IconButtonProps } from '../buttons';
import { Icon, type IconSvg } from '../icons';
import styles from './Menu.module.scss';

export type MenuItem = {
    label: string;
    icon?: IconSvg;
    disabled?: boolean;
    onSelect(): void;
};

// A line between the items around it.
export const menuSeparator = 'separator';

export type MenuEntry = MenuItem | typeof menuSeparator;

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
    const back = useBackGesture(open, () => ref.current?.hidePopover());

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
            const scrollsMenu = inMenu(event.target) && menu.scrollHeight > menu.clientHeight;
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
            event.currentTarget.querySelector<HTMLButtonElement>('[role=menuitem]:enabled')?.focus();
            onOpen?.();
        } else onClose?.();
    };

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const menu = event.currentTarget;
        const enabled = [...menu.querySelectorAll<HTMLButtonElement>('[role=menuitem]:enabled')];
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
            case 'Tab':
                menu.hidePopover();
                return;
            default:
                return;
        }
        event.preventDefault();
    };

    return (
        <div
            ref={ref}
            id={id}
            popover="auto"
            role="menu"
            className={clsx(styles.menu, placement === 'below' && styles.below)}
            style={{ positionAnchor: anchor } as CSSProperties}
            onKeyDown={onKeyDown}
            onToggle={onToggle}
        >
            {heading && <p className={styles.heading}>{heading}</p>}
            {items.map((item, index) =>
                item === menuSeparator ? (
                    <hr key={index} role="separator" className={styles.separator} />
                ) : (
                    <button
                        key={item.label}
                        role="menuitem"
                        className={styles.item}
                        data-pressable
                        disabled={item.disabled}
                        // Hidden by hand before the action: an action that re-renders the
                        // items takes the clicked button out of the DOM before a declarative
                        // hide could run. The action waits for the menu's history entry to
                        // go, see useBackGesture.
                        onClick={() => back.dismiss(item.onSelect)}
                    >
                        {item.icon && <Icon icon={item.icon} />}
                        <span>{item.label}</span>
                    </button>
                ),
            )}
        </div>
    );
}

export type MenuProps = {
    title: string;
    icon: IconSvg;
    items: MenuEntry[];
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
                title={title}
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
