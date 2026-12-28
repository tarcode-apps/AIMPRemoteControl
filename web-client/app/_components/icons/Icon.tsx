import type { IconifyIcon } from '@iconify/types';
import clsx from 'clsx';
import { createElement, type ComponentType, type HTMLAttributes, type SVGProps } from 'react';
import styles from './Icon.module.scss';

/**
 * An icon of Material Symbols, imported from `@iconify-icons/material-symbols/<name>`, or a component that draws one of
 * the client's own, such as the app's sign.
 */
export type IconSvg = IconifyIcon | ComponentType<SVGProps<SVGSVGElement>>;

export type IconProps = Omit<HTMLAttributes<HTMLSpanElement>, 'children'> & {
    icon: IconSvg;
};

export function Icon({ icon, className, ...rest }: IconProps) {
    // Turns and mirrors are drawn by none of the icons the client imports.
    if (typeof icon === 'object' && (icon.rotate || icon.hFlip || icon.vFlip))
        throw new Error('An icon that is turned or mirrored');
    return (
        <span className={clsx(styles.icon, className)} aria-hidden="true" {...rest}>
            {typeof icon === 'function' ? (
                createElement(icon)
            ) : (
                // Iconify's defaults for what the data leaves out.
                <svg
                    viewBox={`${icon.left ?? 0} ${icon.top ?? 0} ${icon.width ?? 16} ${icon.height ?? 16}`}
                    dangerouslySetInnerHTML={{ __html: icon.body }}
                />
            )}
        </span>
    );
}
