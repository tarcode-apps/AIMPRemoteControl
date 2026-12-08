'use client';

import { useBackGesture } from '@/app/_hooks/useBackGesture';
import clsx from 'clsx';
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import styles from './Dialog.module.scss';

export type DialogProps = {
    open: boolean;
    title: string;
    // At the end of the title, such as a button that switches a mode.
    titleAction?: ReactNode;
    onClose(): void;
    // The content is a form: Enter and a submit button among `actions` submit it.
    onSubmit?(): void;
    // Above the scrolling content and below it, always in view.
    header?: ReactNode;
    footer?: ReactNode;
    actions?: ReactNode;
    children: ReactNode;
    className?: string;
    // Floats on a phone too, instead of filling its screen.
    compact?: boolean;
};

// The keys pressed in a dialog are its own, as a menu's are: Escape closes the
// dialog and nothing else, such as the drawer or the player's sheet that opened
// it. Their listeners are on the document, after React's own.
function keepKeys(event: KeyboardEvent) {
    event.stopPropagation();
    event.nativeEvent.stopImmediatePropagation();
}

// A modal on the native dialog, which traps the focus and closes on Escape itself,
// and on the back gesture as the drawer does: in the Android app's web view the
// gesture goes back in the page's history, which knows nothing of the dialog.
export function Dialog({
    open,
    title,
    titleAction,
    onClose,
    onSubmit,
    header,
    footer,
    actions,
    children,
    className,
    compact,
}: DialogProps) {
    const ref = useRef<HTMLDialogElement>(null);
    const titleId = useId();
    useBackGesture(open, () => ref.current?.close());

    useEffect(() => {
        const dialog = ref.current;
        if (!dialog) return;
        if (open && !dialog.open) dialog.showModal();
        else if (!open && dialog.open) dialog.close();
    }, [open]);

    return (
        <dialog
            ref={ref}
            className={clsx(styles.dialog, compact && styles.compact, className)}
            aria-labelledby={titleId}
            onClose={onClose}
            onKeyDown={keepKeys}
        >
            <form
                className={styles.form}
                onSubmit={event => {
                    event.preventDefault();
                    onSubmit?.();
                }}
            >
                <div className={styles.titleBar}>
                    <h2 id={titleId} className={styles.title}>
                        {title}
                    </h2>
                    {titleAction}
                </div>
                {header && <div className={styles.header}>{header}</div>}
                <div className={styles.body}>{children}</div>
                {footer && <div className={styles.footer}>{footer}</div>}
                {actions && <div className={styles.actions}>{actions}</div>}
            </form>
        </dialog>
    );
}
