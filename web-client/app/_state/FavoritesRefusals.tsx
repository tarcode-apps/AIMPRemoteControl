'use client';

import { useToast } from '@/app/_components/toast';
import { onFavoritesRefused, type FavoritesRefusal } from '@/app/_storage/storage';
import type { TFunction } from 'i18next';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

function refusalText(refusal: FavoritesRefusal, t: TFunction): string {
    switch (refusal) {
        case 'changed':
            return t('favorites.notChanged');
        case 'too many':
            return t('favorites.tooMany');
        case 'refused':
        case 'too long':
            return t('favorites.changeFailed');
    }
}

// A change of the favorites is made on the screen at once; where they are kept
// may refuse it later (in the app, which changes them as well), and the list
// goes back to what it is there. That is told here, wherever the user is by then.
export function FavoritesRefusals() {
    const { t } = useTranslation();
    const toast = useToast();
    useEffect(() => onFavoritesRefused(refusal => toast.show(refusalText(refusal, t))), [t, toast]);
    return null;
}
