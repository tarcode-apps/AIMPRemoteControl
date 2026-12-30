'use client';

import { useNavigation } from '@/app/_state/Navigation';
import type { ListModeValue } from './ListMode';

// The way from a list to the extended search, which takes the text a search
// there was typed with, as typed by now; coming back finds the list out of its
// mode.
export function useExtendedSearch(mode: ListModeValue): () => void {
    const { openSecondScreen } = useNavigation();
    return () => {
        const text = mode.query?.trim();
        const url = text ? `/search/?q=${encodeURIComponent(text)}` : '/search/';
        mode.leaveThen(() => openSecondScreen(url));
    };
}
