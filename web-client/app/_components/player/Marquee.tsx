'use client';

import { useMediaQuery } from '@/app/_hooks/useMediaQuery';
import clsx from 'clsx';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import styles from './Marquee.module.scss';

// Per second, in the text's own font size: the pace is the same in letters.
const speed = 1;
const rest = 2000; // milliseconds at either end

const returnTime = 150;

// The runs of the marquees on screen, by their text, and the texts held at their
// start, which a run made meanwhile leaves there too.
const runs = new WeakMap<Element, Animation>();
const held = new WeakSet<Element>();

const texts = (root: Element) => root.querySelectorAll(`.${CSS.escape(styles.text)}`);

// Stops the marquees under `root`, each sliding back to its start, where the
// text is cut at the end only: as the player's sheet sets out, a text cut at
// its start would hang over the cover growing out from beside it.
export function holdMarquees(root: Element) {
    for (const text of texts(root)) {
        if (held.has(text)) continue;
        held.add(text);
        const run = runs.get(text);
        if (!run) continue;
        const from = getComputedStyle(text).transform;
        run.cancel();
        if (from !== 'none') text.animate([{ transform: from }, { transform: 'none' }], returnTime);
    }
}

// Starts the marquees under `root` that holdMarquees stopped, from their start.
export function releaseMarquees(root: Element) {
    for (const text of texts(root)) {
        if (!held.delete(text)) continue;
        runs.get(text)?.play();
    }
}

export type MarqueeProps = {
    className?: string;
    children: ReactNode;
};

// Text that does not fit scrolls back and forth at a steady pace, resting at
// either end; text that fits, or where motion is reduced, is cut with an ellipsis.
export function Marquee({ className, children }: MarqueeProps) {
    const box = useRef<HTMLSpanElement>(null);
    const text = useRef<HTMLSpanElement>(null);
    const [overflow, setOverflow] = useState(0);
    const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
    const scrolling = overflow > 0 && !reducedMotion;

    // The box resizing is observed; the text is measured again when it changes,
    // as while cut it keeps the box's width. The elements are taken once: the
    // observer may report the box's removal after the refs are cleared.
    useEffect(() => {
        const boxElement = box.current!;
        const textElement = text.current!;
        const measure = () => setOverflow(Math.max(0, textElement.scrollWidth - boxElement.clientWidth));
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(boxElement);
        return () => observer.disconnect();
    }, [children]);

    useEffect(() => {
        if (!scrolling) return;
        // Each run rests half the time at each end, and the runs alternate.
        const element = text.current!;
        const fontSize = parseFloat(getComputedStyle(element).fontSize);
        const total = (overflow / (speed * fontSize)) * 1000 + rest;
        const edge = rest / 2 / total;
        const animation = element.animate(
            [
                { transform: 'translateX(0)', offset: 0 },
                { transform: 'translateX(0)', offset: edge },
                { transform: `translateX(${-overflow}px)`, offset: 1 - edge },
                { transform: `translateX(${-overflow}px)`, offset: 1 },
            ],
            { duration: total, iterations: Infinity, direction: 'alternate', easing: 'linear' },
        );
        if (held.has(element)) animation.cancel();
        runs.set(element, animation);
        return () => {
            animation.cancel();
            runs.delete(element);
        };
    }, [scrolling, overflow]);

    return (
        <span ref={box} className={clsx(styles.marquee, className)}>
            <span ref={text} className={clsx(styles.text, scrolling && styles.scrolling)}>
                {children}
            </span>
        </span>
    );
}
