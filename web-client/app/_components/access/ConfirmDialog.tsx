'use client';

import { errorMessage } from '@/app/_api/helpers/errors';
import { useTranslation } from 'react-i18next';
import { TextButton } from '../buttons';
import { Dialog } from '../dialogs';
import styles from './ConfirmDialog.module.scss';

// Asks before something is done that the page does not undo: Cancel, and the
// action by its name, which is the title's unless another is given.
export function ConfirmDialog({
    title,
    question,
    action = title,
    pending,
    error,
    onConfirm,
    onClose,
}: {
    title: string;
    question: string;
    action?: string;
    pending?: boolean;
    error?: unknown;
    onConfirm(): void;
    onClose(): void;
}) {
    const { t } = useTranslation();
    return (
        <Dialog
            open
            compact
            title={title}
            onClose={onClose}
            actions={
                <>
                    <TextButton onClick={onClose}>{t('actions.cancel')}</TextButton>
                    <TextButton disabled={pending} onClick={onConfirm}>
                        {action}
                    </TextButton>
                </>
            }
        >
            <p className={styles.question}>{question}</p>
            {error != null && <p className={styles.error}>{errorMessage(error, t)}</p>}
        </Dialog>
    );
}
