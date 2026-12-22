'use client';

import { useAccessMode } from '@/app/_api/about';
import { useLeave } from '@/app/_api/access';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from './ConfirmDialog';

// Asks before the device ends its own session; `onLeft` once it has. A browser
// then shows the screen that asks to be let in, and the app its list of players.
export function LeaveDialog({ onClose, onLeft }: { onClose(): void; onLeft(): void }) {
    const { t } = useTranslation();
    const mode = useAccessMode();
    const leave = useLeave();
    return (
        <ConfirmDialog
            title={t('about.leave')}
            question={t(`about.leaveConfirm.${mode}`)}
            pending={leave.isPending}
            error={leave.error}
            onConfirm={() => leave.mutate(undefined, { onSuccess: onLeft })}
            onClose={onClose}
        />
    );
}
