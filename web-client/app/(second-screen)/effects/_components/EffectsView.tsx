'use client';

import { effectsOff } from '@/app/_api/effects';
import type { EffectRanges, EffectsPatch, EffectsState, SoundEffect, ValueRange } from '@/app/_api/types';
import { Slider } from '@/app/_components/inputs';
import { formatRate } from '@/app/_utils/format';
import clsx from 'clsx';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import styles from './Effects.module.scss';

type EffectRow = {
    name: SoundEffect;
    // `percent` is the place in the range, `rate` the percent of the recorded sound.
    unit: 'percent' | 'rate' | 'signed';
};

// In the order of the player's own "Sound Effects: General" page.
const soundEffects: readonly EffectRow[] = [
    { name: 'echo', unit: 'percent' },
    { name: 'reverb', unit: 'percent' },
    { name: 'flanger', unit: 'percent' },
    { name: 'chorus', unit: 'percent' },
    { name: 'trueBass', unit: 'percent' },
    { name: 'enhancer', unit: 'percent' },
    { name: 'speed', unit: 'rate' },
    { name: 'tempo', unit: 'rate' },
    { name: 'pitch', unit: 'signed' },
];

function formatEffect(row: EffectRow, range: ValueRange, value: number, t: TFunction, locale: string): string {
    switch (row.unit) {
        case 'percent':
            return t('effects.percent', { value: Math.round(((value - range.min) / (range.max - range.min)) * 100) });
        case 'rate':
            return formatRate(value, t);
        case 'signed':
            return new Intl.NumberFormat(locale, {
                signDisplay: 'exceptZero',
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
            }).format(value);
    }
}

export type EffectsViewProps = {
    state: EffectsState;
    ranges: EffectRanges;
    set(patch: EffectsPatch): void;
    className?: string;
};

export function EffectsView({ state, ranges, set, className }: EffectsViewProps) {
    const { t, i18n } = useTranslation();
    return (
        <div className={clsx(styles.effects, className)}>
            {soundEffects.map(row => {
                const range = ranges[row.name];
                const label = t(`effects.names.${row.name}`);
                const value = state[row.name];
                return (
                    <div key={row.name} className={styles.effect}>
                        <span className={styles.sideLabel}>{label}</span>
                        <span className={styles.sideRow}>
                            <span className={styles.end}>{formatEffect(row, range, range.min, t, i18n.language)}</span>
                            <Slider
                                title={label}
                                value={value}
                                min={range.min}
                                max={range.max}
                                step={range.step}
                                origin={effectsOff[row.name]}
                                className={styles.sideSlider}
                                onChange={next => set({ [row.name]: next })}
                                onCommit={next => set({ [row.name]: next })}
                                onHold={() => set({ [row.name]: effectsOff[row.name] })}
                            />
                            <span className={styles.end}>{formatEffect(row, range, range.max, t, i18n.language)}</span>
                        </span>
                        <span className={styles.sideValue}>{formatEffect(row, range, value, t, i18n.language)}</span>
                    </div>
                );
            })}
        </div>
    );
}
