'use client';

import { useEffect } from 'react';

// A touch the system takes over, as Android does for its back gesture from the
// edge of the screen, ends in Android's web view with a touchcancel alone: no
// pointercancel follows, and whatever waits for the pointer to end, a drag, a
// hold or a press shown, would wait for good. Once no touch is left, each touch
// pointer still down is cancelled here, on the element that has it, as the
// browser would.
export function TouchCancel() {
    useEffect(() => {
        const down = new Map<number, EventTarget>();
        const onPointer = (event: PointerEvent) => {
            if (event.pointerType === 'touch' && event.target) down.set(event.pointerId, event.target);
        };
        const onPointerEnd = (event: PointerEvent) => down.delete(event.pointerId);
        const onTouchCancel = (event: TouchEvent) => {
            if (event.touches.length > 0) return;
            const cancelled = [...down];
            down.clear();
            for (const [pointerId, target] of cancelled) {
                const at = target instanceof Node && !target.isConnected ? window : target;
                at.dispatchEvent(new PointerEvent('pointercancel', { pointerId, pointerType: 'touch', bubbles: true }));
            }
        };
        window.addEventListener('pointerdown', onPointer, true);
        window.addEventListener('gotpointercapture', onPointer, true);
        window.addEventListener('pointerup', onPointerEnd, true);
        window.addEventListener('pointercancel', onPointerEnd, true);
        window.addEventListener('touchcancel', onTouchCancel, true);
        return () => {
            window.removeEventListener('pointerdown', onPointer, true);
            window.removeEventListener('gotpointercapture', onPointer, true);
            window.removeEventListener('pointerup', onPointerEnd, true);
            window.removeEventListener('pointercancel', onPointerEnd, true);
            window.removeEventListener('touchcancel', onTouchCancel, true);
        };
    }, []);

    return null;
}
