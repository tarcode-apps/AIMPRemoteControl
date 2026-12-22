import clsx from 'clsx';
import type { ButtonHTMLAttributes } from 'react';
import styles from './TextButton.module.scss';

export type TextButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
    // Text alone, as in the player's dialogs; or the main action of a screen, filled with the accent, and another
    // one beside it, in a frame; or what cannot be undone, in a frame of its colour, an icon before its text.
    variant?: 'text' | 'filled' | 'outlined' | 'danger';
};

export function TextButton({ type = 'button', variant = 'text', className, children, ...rest }: TextButtonProps) {
    return (
        <button
            type={type}
            className={clsx(
                styles.textButton,
                variant === 'filled' && styles.filled,
                variant === 'outlined' && styles.outlined,
                variant === 'danger' && styles.danger,
                className,
            )}
            {...rest}
        >
            {children}
        </button>
    );
}
