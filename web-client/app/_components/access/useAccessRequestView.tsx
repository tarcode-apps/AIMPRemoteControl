'use client';

import { useSeenDevice } from '@/app/_api/access';
import { accessRequest, useAccessRequest } from '@/app/_api/accessRequest';
import { errorMessage } from '@/app/_api/helpers/errors';
import { usePersistedState } from '@/app/_hooks/usePersistedState';
import DevicesIcon from '@iconify-icons/material-symbols/devices-outline';
import EditIcon from '@iconify-icons/material-symbols/edit-outline';
import clsx from 'clsx';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TextButton } from '../buttons';
import { Icon } from '../icons';
import { TextField } from '../inputs';
import styles from './AccessRequest.module.scss';
import { addressThrough, defaultDeviceName } from './deviceName';

const parseName = (stored: unknown) => (typeof stored === 'string' ? stored : undefined);

export type AccessRequestView = {
    body: ReactNode;
    actions: ReactNode;
    // What Enter does at this step.
    submit(): void;
};

// The steps of this device's request to be let in, for whatever shows them: the
// screen of a page the player refused, or a dialog. `intro` says why to ask,
// where the place does not say it itself. A dialog adds the way out of a step
// that is no request yet, which a screen has none of, and keeps to the look of
// the player's dialogs; a screen has its own, with its main action filled.
export function useAccessRequestView(intro: string | undefined, place: 'screen' | 'dialog'): AccessRequestView {
    const { t } = useTranslation();
    const state = useAccessRequest();
    const fieldId = useId();
    const fallback = defaultDeviceName(t);
    // Kept once the user has given the device a name of their own.
    const [ownName, setOwnName] = usePersistedState('access.deviceName', '', parseName);
    const [typed, setTyped] = useState<string>();
    const name = typed ?? (ownName || fallback);
    const trimmed = name.trim();
    const onScreen = place === 'screen';
    // A screen shows the device as the list of requests will, before it asks.
    const seen = useSeenDevice(onScreen).data;

    const dismiss = !onScreen && <TextButton onClick={accessRequest.cancel}>{t('actions.cancel')}</TextButton>;
    const main = (type: 'submit' | 'button', label: string, onClick?: () => void, disabled?: boolean) => (
        <TextButton
            type={type}
            variant={onScreen ? 'filled' : 'text'}
            className={clsx(onScreen && styles.wideButton)}
            disabled={disabled}
            onClick={onClick}
        >
            {label}
        </TextButton>
    );

    switch (state.step) {
        case 'idle':
        case 'form':
        case 'sending':
        case 'failed': {
            const sending = state.step === 'sending';
            const ask = () => {
                if (sending || !trimmed) return;
                setOwnName(trimmed === fallback ? '' : trimmed);
                void accessRequest.ask(trimmed);
            };
            const failure = state.step === 'failed' && (
                <p className={styles.error} role="alert">
                    {errorMessage(state.error, t)}
                </p>
            );
            const field = (
                <TextField
                    id={fieldId}
                    className={onScreen ? styles.deviceNameField : styles.name}
                    aria-label={onScreen ? t('access.deviceName') : undefined}
                    value={name}
                    maxLength={64}
                    autoComplete="off"
                    disabled={sending}
                    onChange={event => setTyped(event.target.value)}
                />
            );
            return {
                body: onScreen ? (
                    <>
                        <p className={styles.caption}>{t('access.willBeInList')}</p>
                        <div className={styles.device}>
                            <span className={styles.deviceIcon}>
                                <Icon icon={DevicesIcon} />
                            </span>
                            <div className={styles.deviceFacts}>
                                <label className={styles.deviceNameLine}>
                                    {field}
                                    <Icon icon={EditIcon} />
                                </label>
                                <span className={styles.deviceAddress}>
                                    {seen
                                        ? t('access.browserAt', { address: addressThrough(t, seen.address, seen.host) })
                                        : t('access.browser')}
                                </span>
                            </div>
                        </div>
                        {failure}
                    </>
                ) : (
                    <>
                        {intro && <p className={styles.text}>{intro}</p>}
                        <label htmlFor={fieldId} className={styles.label}>
                            {t('access.deviceName')}
                        </label>
                        {field}
                        <p className={styles.hint}>{t('access.deviceNameHint')}</p>
                        {failure}
                    </>
                ),
                actions: (
                    <>
                        {dismiss}
                        {main('submit', t('access.ask'), undefined, sending || !trimmed)}
                    </>
                ),
                submit: ask,
            };
        }
        case 'waiting':
            return {
                body: (
                    <>
                        <p className={styles.text} role="status">
                            {t(state.hasManagers ? 'access.allowAtPlayerOrDevice' : 'access.allowAtPlayer')}
                        </p>
                        <p className={styles.caption}>{t('access.inList')}</p>
                        <div className={styles.device}>
                            <span className={styles.deviceIcon}>
                                <Icon icon={DevicesIcon} />
                            </span>
                            <dl className={styles.deviceFacts}>
                                <dt>{t('access.deviceName')}</dt>
                                <dd className={styles.deviceName}>{state.name}</dd>
                                <dt>{t('about.address')}</dt>
                                <dd className={styles.deviceAddress}>
                                    {t('access.browserAt', { address: addressThrough(t, state.address, state.host) })}
                                </dd>
                            </dl>
                        </div>
                    </>
                ),
                actions: onScreen ? (
                    <TextButton variant="outlined" className={styles.wideButton} onClick={accessRequest.cancel}>
                        {t('access.cancelRequest')}
                    </TextButton>
                ) : (
                    <TextButton onClick={accessRequest.cancel}>{t('access.cancelRequest')}</TextButton>
                ),
                submit() {},
            };
        case 'declined':
        case 'expired': {
            const again = () => void accessRequest.ask(state.name);
            return {
                body: (
                    <p className={styles.text} role="status">
                        {t(`access.${state.step}`)}
                    </p>
                ),
                actions: (
                    <>
                        {dismiss}
                        {main('submit', t('actions.retry'))}
                    </>
                ),
                submit: again,
            };
        }
    }
}
