'use client';

import { usePointerDrag } from '@/app/_hooks/usePointerDrag';
import type { Virtualizer } from '@tanstack/react-virtual';
import clsx from 'clsx';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import styles from './FastScroll.module.scss';
import type { PlaylistRows } from './playlistRows';

export type FastScrollProps = {
    // The list, the only child.
    scrollRef: RefObject<HTMLElement | null>;
    // Named beside the thumb while it is dragged: the group at the top of the list.
    label?: string;
    // Told as a drag of the thumb begins and ends: the rows the list keeps ready
    // around the viewport are of no use while every frame draws at the offset
    // it is given, and it may spare them.
    onDragChange?(dragging: boolean): void;
    // Where there is no mouse, the browser's scrollbar stays.
    mouseOnly?: boolean;
    children: ReactNode;
};

// The group at the top of a list, to name beside the thumb; a list of one
// group has nothing to tell apart.
export function topGroupName(
    rows: PlaylistRows,
    virtualizer: Pick<Virtualizer<Element, Element>, 'scrollOffset' | 'getVirtualItemForOffset'>,
): string | undefined {
    if (rows.groupCount < 2) return undefined;
    const top = virtualizer.getVirtualItemForOffset(virtualizer.scrollOffset ?? 0);
    return top && rows.groupAt(top.index)?.name;
}

// Pixels per line of a wheel that counts lines: about a row.
const wheelLine = 40;

const clamp = (progress: number) => Math.min(Math.max(progress, 0), 1);

// Milliseconds the thumb keeps its colour after the list has moved.
const scrollingShown = 900;

type DragGeometry = { travel: number; range: number; from: number };

// A thumb to drag through a long list, as the player's Android app has, in
// place of the browser's scrollbar: shown whenever the list overflows. A mouse
// may press anywhere along its way: the thumb comes there and is taken.
export function FastScroll({ scrollRef, label, onDragChange, mouseOnly, children }: FastScrollProps) {
    const trackRef = useRef<HTMLDivElement>(null);
    const thumbRef = useRef<HTMLDivElement | null>(null);
    const [overflowing, setOverflowing] = useState(false);
    // Where the thumb stands, 0 to 1. Written to the thumb itself rather than
    // rendered: a drag moves it on every frame, and the frame's budget is the rows'.
    const progress = useRef(0);
    // The part of the list in view, 0 to 1, which the thumb is of its track.
    const visible = useRef(1);
    // The thumb's travel and the list's, and where the thumb was, as a drag began.
    const geometry = useRef<DragGeometry | null>(null);

    const place = (next: number) => {
        progress.current = next;
        thumbRef.current?.style.setProperty('--progress', String(next));
    };

    // The bar and the thumb lie over the list, not in it: a wheel over them is
    // handed on. They listen themselves and not the track, which covers the
    // list: a wheel over an element that may stop it waits for the page.
    const handWheelOn = useCallback(
        (element: HTMLDivElement) => {
            const onWheel = (event: WheelEvent) => {
                const list = scrollRef.current;
                if (!list) return;
                event.preventDefault();
                const unit =
                    event.deltaMode === WheelEvent.DOM_DELTA_LINE
                        ? wheelLine
                        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
                          ? list.clientHeight
                          : 1;
                list.scrollBy({ top: event.deltaY * unit });
            };
            element.addEventListener('wheel', onWheel, { passive: false });
            return () => element.removeEventListener('wheel', onWheel);
        },
        [scrollRef],
    );
    const setThumb = useCallback(
        (thumb: HTMLDivElement) => {
            thumbRef.current = thumb;
            thumb.style.setProperty('--progress', String(progress.current));
            thumb.style.setProperty('--visible', String(visible.current));
            const unhandWheel = handWheelOn(thumb);
            return () => {
                unhandWheel();
                thumbRef.current = null;
            };
        },
        [handWheelOn],
    );

    const follow = useCallback(() => {
        const list = scrollRef.current;
        if (!list) return;
        const range = list.scrollHeight - list.clientHeight;
        setOverflowing(range > 0);
        const part = list.clientHeight / Math.max(list.scrollHeight, 1);
        if (part !== visible.current) {
            visible.current = part;
            thumbRef.current?.style.setProperty('--visible', String(part));
        }
        if (range > 0 && !geometry.current) place(Math.min(list.scrollTop / range, 1));
    }, [scrollRef]);

    // The list's size is read once a frame, just before the frame is drawn:
    // reading it lays the list out, and in the commit or the scroll event that
    // would be done while the list is still changing, and done again.
    const frame = useRef(0);
    const schedule = useCallback(() => {
        frame.current ||= requestAnimationFrame(() => {
            frame.current = 0;
            follow();
        });
    }, [follow]);

    // The list redraws its parent as its rows change, which redraws this.
    useLayoutEffect(schedule);

    useEffect(() => {
        const list = scrollRef.current;
        const track = trackRef.current;
        if (!list || !track) return;
        let shown = 0;
        const onScroll = () => {
            schedule();
            // Told to the styles past React, as the thumb's place is.
            if (!shown) track.dataset.scrolling = '';
            window.clearTimeout(shown);
            shown = window.setTimeout(() => {
                shown = 0;
                delete track.dataset.scrolling;
            }, scrollingShown);
        };
        list.addEventListener('scroll', onScroll, { passive: true });
        return () => {
            list.removeEventListener('scroll', onScroll);
            window.clearTimeout(shown);
        };
    }, [scrollRef, schedule]);

    // What changes its size without redrawing this, as the sidebar does.
    useEffect(() => {
        const list = scrollRef.current;
        if (!list) return;
        const observer = new ResizeObserver(follow);
        observer.observe(list);
        if (list.firstElementChild) observer.observe(list.firstElementChild);
        return () => observer.disconnect();
    }, [follow, scrollRef]);

    const scrollTo = (next: number, range: number) => {
        const list = scrollRef.current;
        if (!list) return;
        place(next);
        list.scrollTop = next * range;
        // The browser would tell the list of its new offset only in the next
        // frame, after this one is drawn with the rows of the old one; told
        // now, the list draws this frame with the rows of this offset.
        list.dispatchEvent(new Event('scroll'));
    };

    const drag = usePointerDrag({
        axis: 'y',
        // From the press, as a scrollbar's thumb.
        threshold: 0,
        onStart: event => {
            const list = scrollRef.current;
            const track = trackRef.current;
            const thumb = thumbRef.current;
            if (!list || !track || !thumb) return false;
            const travel = track.clientHeight - thumb.offsetHeight;
            if (travel <= 0) return false;
            const range = list.scrollHeight - list.clientHeight;
            const pointer = event.clientY - track.getBoundingClientRect().top;
            if (!(event.target instanceof Node && thumb.contains(event.target))) {
                // Beside the thumb: it comes to the pointer and is taken as far from the end of its
                // stroke as the press was, by the middle at most. Always the middle would make a long
                // thumb leap by half its length for a press just past its end.
                const middle = progress.current * travel + thumb.offsetHeight / 2;
                const half = parseFloat(getComputedStyle(thumb, '::before').height) / 2;
                const away = Math.abs(pointer - middle) - half;
                const offMiddle = Math.max(half - away, 0) * Math.sign(pointer - middle);
                scrollTo(clamp((pointer - offMiddle - thumb.offsetHeight / 2) / travel), range);
            }
            // Away from the track too the pointer is the thumb's: nothing under it takes its hover or cursor.
            track.setPointerCapture(event.pointerId);
            // Where along the thumb it is held, for the label to stand there.
            thumb.style.setProperty('--held-at', `${pointer - progress.current * travel}px`);
            geometry.current = { travel, range, from: progress.current };
        },
        onMove: delta => {
            const drag = geometry.current;
            if (drag) scrollTo(clamp(drag.from + delta / drag.travel), drag.range);
        },
        onRelease: () => {
            geometry.current = null;
        },
    });

    useEffect(() => {
        onDragChange?.(drag.dragging);
    }, [drag.dragging, onDragChange]);

    return (
        <div className={clsx(styles.frame, mouseOnly && styles.mouseOnly)} data-testid="fast-scroll">
            {children}
            <div
                ref={trackRef}
                className={clsx(styles.track, drag.dragging && styles.dragging)}
                aria-hidden
                onPointerDown={event => {
                    // The pager under the list would take it for a swipe, and
                    // a mouse would select the text it passes.
                    event.stopPropagation();
                    event.preventDefault();
                    drag.handlers.onPointerDown(event);
                }}
            >
                {overflowing && (
                    <>
                        <div ref={handWheelOn} className={styles.bar} data-testid="scroll-bar" />
                        <div ref={setThumb} className={styles.thumb} data-testid="scroll-thumb">
                            {drag.dragging && label && (
                                <span className={styles.label} data-testid="scroll-label">
                                    {label}
                                </span>
                            )}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
