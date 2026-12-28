'use client';

import { useBackGesture } from '@/app/_hooks/useBackGesture';
import { useMediaQuery } from '@/app/_hooks/useMediaQuery';
import { media } from '@/app/_styles/media';
import clsx from 'clsx';
import { createContext, useContext, useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './Dialog.module.scss';

export type DialogProps = {
    open: boolean;
    title: string;
    // Before the title, such as the logo of what the dialog tells of.
    icon?: ReactNode;
    // Lines under the title, each cut to the width there is.
    subtitle?: string | readonly string[];
    // A low window, which has the lines after the title in its line, has them under
    // the title and the buttons instead.
    subtitleBelow?: boolean;
    // At the end of the title, such as a button that switches a mode.
    titleAction?: ReactNode;
    onClose(): void;
    // The content is a form: Enter and a submit button among `actions` submit it.
    onSubmit?(): void;
    // Above the scrolling content and below it, always in view.
    header?: ReactNode;
    // The header stands beside the content in a window too low for one above the other.
    headerBeside?: boolean;
    footer?: ReactNode;
    actions?: ReactNode;
    // Before the buttons, such as links; at the bottom of a low window, which has
    // the buttons in the title's line.
    actionsStart?: ReactNode;
    children: ReactNode;
    className?: string;
    // Floats on a phone too, instead of filling its screen.
    compact?: boolean;
    // Opens with the focus on the title, for a dialog to be read before a field of it
    // is typed in; Tab goes on to what the dialog holds.
    focusTitle?: boolean;
};

// Where the dialogs under it stand in the page, for those opened from what moves
// about it: a modal dialog closes when its element is moved.
export const DialogHostContext = createContext<HTMLElement | null>(null);

// The keys pressed in a dialog are its own, as a menu's are: Escape closes the
// dialog and nothing else, such as the drawer or the player's sheet that opened
// it. Their listeners are on the document, after React's own.
function keepKeys(event: KeyboardEvent) {
    event.stopPropagation();
    event.nativeEvent.stopImmediatePropagation();
}

// What takes the focus of a dialog among its content.
const focusable =
    ':is(input:not([type="hidden"]), textarea, select, button, [tabindex]):not(:disabled, [tabindex="-1"])';

// What is typed in, with the on-screen keyboard up.
const typedIn = 'textarea, input:not([type="checkbox"], [type="radio"], [type="range"])';

// A modal on the native dialog, which traps the focus and closes on Escape itself.
// It closes on a click beside it too, and on the back gesture as the drawer does: in
// the Android app's web view the gesture goes back in the page's history, which knows
// nothing of the dialog.
// A dialog over another goes beside it, not among its children: its form would be
// one inside another, which the browser submits itself, past React, reloading the
// page.
export function Dialog({
    open,
    title,
    icon,
    subtitle,
    subtitleBelow,
    titleAction,
    onClose,
    onSubmit,
    header,
    headerBeside,
    footer,
    actions,
    actionsStart,
    children,
    className,
    compact,
    focusTitle = false,
}: DialogProps) {
    const ref = useRef<HTMLDialogElement>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const body = useRef<HTMLDivElement>(null);
    const held = useRef<HTMLDivElement>(null);
    const titleId = useId();
    const host = useContext(DialogHostContext);
    const lowAndWide = useMediaQuery(media.lowAndWide);
    // There is no place beside it then: the room around its form is the insets.
    const fillsScreen = useMediaQuery(media.drawerModal) && !compact;
    // Where the click began: one that selects text in a field may end beside the dialog.
    const pressedBeside = useRef(false);
    const linesBelow = lowAndWide && subtitleBelow;
    const bottom = lowAndWide && actionsStart;
    useBackGesture(open, () => ref.current?.close());

    useEffect(() => {
        const dialog = ref.current;
        if (!dialog) return;
        if (open && !dialog.open) {
            // The dialog gives the focus by the attribute, which React does not write.
            heading.current?.toggleAttribute('autofocus', focusTitle);
            dialog.showModal();
            // Content that scrolls is given the focus itself, before what it holds, so a
            // dialog too tall for the window would open with no field to type in.
            const content = body.current;
            if (content && document.activeElement === content)
                content.querySelector<HTMLElement>(focusable)?.focus({ preventScroll: true });
        } else if (!open && dialog.open) dialog.close();
    }, [open, focusTitle]);

    // What follows the room the content has, whatever changes it: a scroll, the
    // window's size or what the dialog holds.
    useEffect(() => {
        const dialog = ref.current;
        const content = body.current;
        if (!open || !dialog || !content || !held.current) return;
        // Tells the styles at which edges the content goes on.
        const mark = () => {
            content.toggleAttribute('data-more-above', content.scrollTop > 0);
            content.toggleAttribute(
                'data-more-below',
                content.scrollTop + content.clientHeight < content.scrollHeight - 1,
            );
        };
        const laidOut = () => {
            mark();
            // The field typed in stays in view when the on-screen keyboard takes the room.
            const focused = document.activeElement;
            if (focused?.matches(typedIn) && dialog.contains(focused)) focused.scrollIntoView({ block: 'nearest' });
        };
        const resized = new ResizeObserver(laidOut);
        for (const part of [dialog, content, held.current]) resized.observe(part);
        content.addEventListener('scroll', mark, { passive: true });
        return () => {
            resized.disconnect();
            content.removeEventListener('scroll', mark);
        };
    }, [open]);

    const subtitleLines = subtitle && (
        <p className={clsx(styles.subtitle, subtitleBelow && styles.subtitleBelow)}>
            {[subtitle].flat().map((line, index) => (
                <span key={index} className={styles.subtitleLine}>
                    {line}
                </span>
            ))}
        </p>
    );

    const dialog = (
        <dialog
            ref={ref}
            className={clsx(
                styles.dialog,
                compact && styles.compact,
                header && headerBeside && styles.headerBeside,
                className,
            )}
            aria-labelledby={titleId}
            // React passes the close of a dialog inside this one up its tree as well.
            onClose={event => event.target === event.currentTarget && onClose()}
            onKeyDown={keepKeys}
            // The backdrop is the dialog's own, and so is the room around the card of one
            // that fills a cramped window; the form covers all the rest.
            onPointerDown={event => {
                pressedBeside.current = event.target === event.currentTarget;
            }}
            onClick={event => {
                if (pressedBeside.current && event.target === event.currentTarget && !fillsScreen)
                    event.currentTarget.close();
            }}
        >
            <form
                className={styles.form}
                onSubmit={event => {
                    event.preventDefault();
                    onSubmit?.();
                }}
            >
                <div className={styles.titleBar}>
                    {icon && <div className={styles.titleIcon}>{icon}</div>}
                    <div className={styles.titleText}>
                        <h2 ref={heading} id={titleId} className={styles.title} tabIndex={focusTitle ? -1 : undefined}>
                            {title}
                        </h2>
                        {!linesBelow && subtitleLines}
                    </div>
                    {titleAction}
                </div>
                {linesBelow && subtitleLines}
                {header && <div className={styles.header}>{header}</div>}
                <div ref={body} className={styles.body}>
                    <div ref={held} className={styles.content}>
                        {children}
                    </div>
                </div>
                {(footer || bottom) && (
                    <div className={styles.footer}>
                        {footer}
                        {bottom}
                    </div>
                )}
                {actions && (
                    <div className={styles.actions}>
                        {!bottom && actionsStart}
                        {actions}
                    </div>
                )}
            </form>
        </dialog>
    );
    return host ? createPortal(dialog, host) : dialog;
}
