'use client';

import { useToast } from '@/app/_components/toast';
import { useTranslation } from 'react-i18next';

// The clipboard API needs a secure context, which a player reached by its
// address on the network is not; the old command works there. It copies what is
// selected in a field, which stands for the moment in the dialog the copy was
// asked from: under a modal dialog the rest of the page takes no selection.
async function copyText(text: string): Promise<boolean> {
    if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        return true;
    }
    const asked = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position: fixed; top: 0; left: 0; opacity: 0; pointer-events: none';
    (asked?.closest('dialog') ?? document.body).append(area);
    area.select();
    try {
        return document.execCommand('copy');
    } finally {
        area.remove();
        asked?.focus({ preventScroll: true });
    }
}

// Copies a text and tells in the toast whether it did.
export function useCopy(): (text: string) => void {
    const { t } = useTranslation();
    const toast = useToast();
    return text => {
        void copyText(text)
            .catch(() => false)
            .then(done => toast.show(t(done ? 'clipboard.copied' : 'clipboard.failed')));
    };
}
