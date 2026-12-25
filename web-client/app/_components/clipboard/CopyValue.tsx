import clsx from 'clsx';
import type { ComponentProps } from 'react';
import styles from './CopyValue.module.scss';

type CopyValueProps = Omit<ComponentProps<'button'>, 'type' | 'className'> & {
    // With nothing to copy it does not answer the pointer.
    idle?: boolean;
};

// A value as a button that copies it on a click: as wide as its text and looking
// like it. What the click does is the caller's, by `useCopy`.
export function CopyValue({ idle, ...button }: CopyValueProps) {
    return <button type="button" className={clsx(styles.value, idle && styles.idle)} {...button} />;
}
