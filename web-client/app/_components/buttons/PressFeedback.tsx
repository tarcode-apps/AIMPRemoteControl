'use client';

import { onDragStart } from '@/app/_hooks/usePointerDrag';
import { useEffect } from 'react';

const showDelay = 150;
const tapFlash = 150;
const controls = 'button, a, input, label, select, [role="slider"]';

// The press of a finger or the mouse on a row that is no button of ours, such
// as an item of a menu or of the drawer: `data-pressed` on the nearest
// `[data-pressable]`, as the buttons have it (useHold), for their styles; not
// where a control of its own in it is pressed, as a track's menu button. It
// lasts until the press ends, leaves the row, or turns into a drag or a scroll.
// A finger shows after a moment, so that a scroll starting on a row does not
// flash it, and a tap shorter than that flashes as it ends. Listened for on the
// window, where a press reaches whoever stops it on its way, as an open menu
// does.
export function PressFeedback() {
    useEffect(() => {
        // The flash of a tap has no pointer any more.
        let pressed: { element: Element; pointerId: number | null } | null = null;
        let timer: number | undefined;
        const show = (element: Element) => element.setAttribute('data-pressed', '');
        const release = () => {
            window.clearTimeout(timer);
            pressed?.element.removeAttribute('data-pressed');
            pressed = null;
        };
        const onPointerDown = (event: PointerEvent) => {
            release();
            if (event.button !== 0 || !(event.target instanceof Element)) return;
            const element = event.target.closest(`[data-pressable], ${controls}`);
            if (!element?.matches('[data-pressable]:not(:disabled)')) return;
            pressed = { element, pointerId: event.pointerId };
            if (event.pointerType === 'touch') timer = window.setTimeout(() => show(element), showDelay);
            else show(element);
        };
        const onPointerMove = (event: PointerEvent) => {
            if (event.pointerId !== pressed?.pointerId) return;
            const box = pressed.element.getBoundingClientRect();
            const inside =
                event.clientX >= box.left &&
                event.clientX <= box.right &&
                event.clientY >= box.top &&
                event.clientY <= box.bottom;
            if (!inside) release();
        };
        const onPointerUp = (event: PointerEvent) => {
            if (event.pointerId !== pressed?.pointerId) return;
            const { element } = pressed;
            const shown = element.hasAttribute('data-pressed');
            release();
            if (shown) return;
            show(element);
            pressed = { element, pointerId: null };
            timer = window.setTimeout(release, tapFlash);
        };
        const onPointerCancel = (event: PointerEvent) => {
            if (event.pointerId === pressed?.pointerId) release();
        };
        const stopListening = onDragStart(pointerId => {
            if (pointerId === pressed?.pointerId) release();
        });
        window.addEventListener('pointerdown', onPointerDown, true);
        window.addEventListener('pointermove', onPointerMove, true);
        window.addEventListener('pointerup', onPointerUp, true);
        window.addEventListener('pointercancel', onPointerCancel, true);
        return () => {
            release();
            stopListening();
            window.removeEventListener('pointerdown', onPointerDown, true);
            window.removeEventListener('pointermove', onPointerMove, true);
            window.removeEventListener('pointerup', onPointerUp, true);
            window.removeEventListener('pointercancel', onPointerCancel, true);
        };
    }, []);

    return null;
}
