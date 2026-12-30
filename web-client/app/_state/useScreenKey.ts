'use client';

import { useGlobalKey, type GlobalKeyOptions } from '@/app/_hooks/useGlobalKey';
import { useNavigation } from './Navigation';

// A key of the screen, pressed anywhere on the page. Under the player's sheet
// the screen is out of view, and the key is not the screen's.
export function useScreenKey(
    matches: (event: KeyboardEvent) => boolean,
    onKey?: (event: KeyboardEvent) => void,
    options?: GlobalKeyOptions,
) {
    const { playerUp } = useNavigation();
    useGlobalKey(event => !playerUp && matches(event), onKey, options);
}
