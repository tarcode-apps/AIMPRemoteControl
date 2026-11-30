import clsx from 'clsx';
import type { ComponentType, HTMLAttributes, SVGProps } from 'react';
import styles from './Icon.module.scss';

/** An icon of Material Symbols, imported from `~icons/material-symbols/<name>`. */
export type IconSvg = ComponentType<SVGProps<SVGSVGElement>>;

export type IconProps = Omit<HTMLAttributes<HTMLSpanElement>, 'children'> & {
    icon: IconSvg;
};

export function Icon({ icon: Svg, className, ...rest }: IconProps) {
    return (
        <span className={clsx(styles.icon, className)} aria-hidden="true" {...rest}>
            <Svg />
        </span>
    );
}
