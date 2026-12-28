'use client';

import { useAccessMode } from '@/app/_api/about';
import { useOwnSession, type DeviceKind } from '@/app/_api/access';
import {
    permissionNames,
    useAllowRequest,
    useConnections,
    useDeclineRequest,
    useEndAllSessions,
    useRevokeSession,
    useUpdateSession,
    type AccessRequestRow,
    type SessionPermissions,
    type SessionRow,
} from '@/app/_api/connections';
import { errorMessage } from '@/app/_api/helpers/errors';
import { useSettings } from '@/app/_api/settings';
import type { Permissions } from '@/app/_api/types';
import { afterBacks } from '@/app/_hooks/useBackGesture';
import BlockOutlineIcon from '@iconify-icons/material-symbols/block-outline';
import ChevronRightIcon from '@iconify-icons/material-symbols/chevron-right';
import ComputerOutlineIcon from '@iconify-icons/material-symbols/computer-outline';
import InfoOutlineIcon from '@iconify-icons/material-symbols/info-outline';
import LinkOffIcon from '@iconify-icons/material-symbols/link-off';
import LogoutIcon from '@iconify-icons/material-symbols/logout';
import MoreVertIcon from '@iconify-icons/material-symbols/more-vert';
import SmartphoneOutlineIcon from '@iconify-icons/material-symbols/smartphone-outline';
import WarningOutlineIcon from '@iconify-icons/material-symbols/warning-outline';
import type { TFunction } from 'i18next';
import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TextButton } from '../buttons';
import { ConfirmDialog, Dialog } from '../dialogs';
import { Icon, type IconSvg } from '../icons';
import { Switch, TextField } from '../inputs';
import { Menu } from '../menus';
import { useErrorToast, useToast } from '../toast';
import styles from './ConnectionsDialog.module.scss';
import type { AskedToShow } from './connectionsDialogState';
import { addressThrough } from './deviceName';
import { LeaveDialog } from './LeaveDialog';

// "5 minutes ago", in the words of the language; the day once that is a month
// back.
function ago(time: number, language: string, t: TFunction): string {
    const minutes = Math.floor((Date.now() - time) / 60_000);
    if (minutes < 1) return t('connections.justNow');
    const format = new Intl.RelativeTimeFormat(language, { numeric: 'always' });
    if (minutes < 60) return format.format(-minutes, 'minute');
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return format.format(-hours, 'hour');
    const days = Math.floor(hours / 24);
    if (days < 30) return format.format(-days, 'day');
    return new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(time);
}

// The parts of one line; a part that is not there is left out.
const details = (...parts: (string | false)[]) => parts.filter(Boolean).join(' · ');

function kindIcon(kind: DeviceKind): IconSvg {
    switch (kind) {
        case 'browser':
            return ComputerOutlineIcon;
        case 'app':
            return SmartphoneOutlineIcon;
    }
}

function KindIcon({ kind }: { kind: DeviceKind }) {
    const { t } = useTranslation();
    return (
        <span className={styles.avatar} role="img" aria-label={t(`connections.kind.${kind}`)}>
            <Icon icon={kindIcon(kind)} />
        </span>
    );
}

// The permissions of one device. One it lacks is given only by a session that
// has it; one it has, as `held` tells, may be taken away and given back.
function PermissionList({
    name,
    permissions,
    held,
    mine,
    disabled,
    onChange,
}: {
    name: string;
    permissions: SessionPermissions;
    held?: SessionPermissions;
    mine: Permissions;
    disabled?: boolean;
    onChange(permissions: SessionPermissions): void;
}) {
    const { t } = useTranslation();
    return (
        <>
            <h3 className={styles.heading}>{t('connections.permissionsTitle')}</h3>
            <ul className={styles.permissions} aria-label={t('connections.permissions', { name })}>
                {permissionNames.map(permission => {
                    const locked = disabled || (!held?.[permission] && !mine[permission]);
                    const label = t(`connections.permission.${permission}`);
                    return (
                        <li key={permission}>
                            <label className={styles.permission} data-disabled={locked || undefined}>
                                <span>{label}</span>
                                <Switch
                                    title={label}
                                    checked={permissions[permission]}
                                    disabled={locked}
                                    onChange={event => onChange({ ...permissions, [permission]: event.target.checked })}
                                />
                            </label>
                        </li>
                    );
                })}
            </ul>
        </>
    );
}

// The name a device has in the lists, as the dialog of the device changes it.
function NameField({
    value,
    disabled,
    onChange,
}: {
    value: string;
    disabled?: boolean;
    onChange(value: string): void;
}) {
    const { t } = useTranslation();
    const id = useId();
    return (
        <>
            <label htmlFor={id} className={styles.heading}>
                {t('access.deviceName')}
            </label>
            <TextField
                id={id}
                className={styles.nameField}
                value={value}
                maxLength={64}
                autoComplete="off"
                disabled={disabled}
                onChange={event => onChange(event.target.value)}
            />
        </>
    );
}

// What the session of the page may give of `wanted`.
function heldOf(wanted: SessionPermissions, mine: Permissions): SessionPermissions {
    const held = { ...wanted };
    for (const permission of permissionNames) held[permission] = wanted[permission] && mine[permission] === true;
    return held;
}

// What is to be known before the device is let in or put out, in a block of its
// own: what it is about, and what to do about it under that.
function Note({ icon, hint, children }: { icon: IconSvg; hint: string; children: ReactNode }) {
    return (
        <div className={styles.note}>
            <span className={styles.noteIcon}>
                <Icon icon={icon} />
            </span>
            <p className={styles.noteText}>
                <span>{children}</span>
                <span className={styles.noteHint}>{hint}</span>
            </p>
        </div>
    );
}

// A device that asks to be let in. It is let in from a dialog of its own, where
// its permissions are chosen; the whole block opens it. Once allowed, it waits for the device to come for
// its session, which the device does when it next asks: until then its icon
// pulses, and there is nothing to answer.
function RequestItem({ request, onOpen }: { request: AccessRequestRow; onOpen(): void }) {
    const { t, i18n } = useTranslation();
    const showError = useErrorToast();
    const decline = useDeclineRequest();
    const opens = !request.allowed && !decline.isPending;

    return (
        <li
            className={styles.request}
            data-testid="access-request"
            data-allowed={request.allowed || undefined}
            data-pressable={opens || undefined}
            // For the pointer alone: from the keyboard Allow opens the same.
            onClick={event => {
                if (opens && !(event.target as Element).closest('button')) onOpen();
            }}
        >
            <div className={styles.row}>
                <span className={styles.kind} data-waiting={request.allowed || undefined}>
                    <KindIcon kind={request.kind} />
                </span>
                <span className={styles.head}>
                    <span className={styles.label}>
                        {t(request.allowed ? 'connections.connecting' : 'connections.waits')}
                    </span>
                    <span className={styles.name}>{request.name}</span>
                    <span className={styles.details}>
                        {details(
                            t(`connections.kind.${request.kind}`),
                            addressThrough(t, request.address, request.host),
                            ago(request.created, i18n.language, t),
                        )}
                    </span>
                </span>
            </div>
            {!request.allowed && (
                <div className={styles.actions}>
                    <TextButton
                        disabled={decline.isPending}
                        onClick={() => decline.mutate(request.id, { onError: showError })}
                    >
                        {t('connections.decline')}
                    </TextButton>
                    <TextButton disabled={decline.isPending} onClick={onOpen}>
                        {t('connections.allow')}
                    </TextButton>
                </div>
            )}
        </li>
    );
}

// A device that was let in; it opens a dialog of its own.
function SessionItem({ session, onOpen }: { session: SessionRow; onOpen(): void }) {
    const { t, i18n } = useTranslation();
    return (
        <li data-testid="session">
            <button type="button" className={styles.sessionRow} data-pressable onClick={onOpen}>
                <KindIcon kind={session.kind} />
                <span className={styles.head}>
                    <span className={styles.name}>
                        {session.name}
                        {session.current && <span className={styles.chip}>{t('connections.thisDevice')}</span>}
                    </span>
                    <span className={styles.details}>
                        {details(session.address, ago(session.lastUsed, i18n.language, t))}
                    </span>
                </span>
                <Icon icon={ChevronRightIcon} className={styles.chevron} />
            </button>
        </li>
    );
}

// A device that asks to be let in, with the permissions it would get. A request
// that came by a name that is not the computer's may be another site's own: that
// is told before it is let in, and Enter does not let it in, as Cancel is the
// default in the player's own window.
function RequestDialog({
    request,
    defaults,
    mine,
    onClose,
}: {
    request: AccessRequestRow;
    defaults: SessionPermissions;
    mine: Permissions;
    onClose(): void;
}) {
    const { t, i18n } = useTranslation();
    const allow = useAllowRequest();
    const decline = useDeclineRequest();
    const pending = allow.isPending || decline.isPending;
    const [permissions, setPermissions] = useState(() => heldOf(defaults, mine));
    const [name, setName] = useState(request.name);
    const trimmed = name.trim();
    const allowNow = () => {
        if (pending || !trimmed) return;
        allow.mutate(
            { id: request.id, permissions, ...(trimmed !== request.name && { name: trimmed }) },
            { onSuccess: onClose },
        );
    };

    return (
        <Dialog
            open
            compact
            focusTitle
            className={styles.dialog}
            icon={<KindIcon kind={request.kind} />}
            title={request.name}
            subtitle={[
                details(t(`connections.kind.${request.kind}`), request.address),
                t('connections.waitsSince', { time: ago(request.created, i18n.language, t) }),
            ]}
            subtitleBelow
            onClose={onClose}
            onSubmit={request.host ? undefined : allowNow}
            actions={
                <>
                    <TextButton onClick={onClose}>{t('actions.cancel')}</TextButton>
                    <TextButton
                        type={request.host ? 'button' : 'submit'}
                        disabled={pending || !trimmed}
                        onClick={request.host ? allowNow : undefined}
                    >
                        {t('connections.allow')}
                    </TextButton>
                </>
            }
        >
            {request.host && (
                <Note icon={WarningOutlineIcon} hint={t('connections.viaHostHint')}>
                    {t('connections.viaHost', { host: request.host })}
                </Note>
            )}
            <NameField value={name} disabled={pending} onChange={setName} />
            <PermissionList
                name={request.name}
                permissions={permissions}
                mine={mine}
                disabled={pending}
                onChange={setPermissions}
            />
            <TextButton
                variant="danger"
                className={styles.apart}
                disabled={pending}
                onClick={() => decline.mutate(request.id, { onSuccess: onClose })}
            >
                <Icon icon={BlockOutlineIcon} />
                {t('connections.decline')}
            </TextButton>
            {(allow.error || decline.error) && (
                <p className={styles.error}>{errorMessage(allow.error ?? decline.error, t)}</p>
            )}
        </Dialog>
    );
}

// A device that was let in: its name and permissions change when they are saved.
// Revoking its access is apart from them, and asked about first. The device the
// page is on leaves instead, where the page can end its session: so does a
// browser, and the app forgets its token too.
function SessionDialog({ session, mine, onClose }: { session: SessionRow; mine: Permissions; onClose(): void }) {
    const { t, i18n } = useTranslation();
    const mode = useAccessMode();
    const update = useUpdateSession();
    const revoke = useRevokeSession();
    const pending = update.isPending || revoke.isPending;
    const own = useOwnSession();
    const leaves = session.current && own?.id === session.id;
    const [confirming, setConfirming] = useState(false);
    const [leaving, setLeaving] = useState(false);
    const [name, setName] = useState(session.name);
    const [permissions, setPermissions] = useState(session.permissions);
    const trimmed = name.trim();
    const save = () => {
        if (pending || !trimmed) return;
        const changes = {
            ...(trimmed !== session.name && { name: trimmed }),
            ...(permissionNames.some(key => permissions[key] !== session.permissions[key]) && { permissions }),
        };
        if (Object.keys(changes).length === 0) onClose();
        else update.mutate({ id: session.id, ...changes }, { onSuccess: onClose });
    };

    return (
        <>
            <Dialog
                open
                compact
                focusTitle
                className={styles.dialog}
                icon={<KindIcon kind={session.kind} />}
                title={session.name}
                subtitle={[
                    details(t(`connections.kind.${session.kind}`), session.address),
                    t('connections.lastUsed', { time: ago(session.lastUsed, i18n.language, t) }),
                ]}
                subtitleBelow
                onClose={onClose}
                onSubmit={save}
                actions={
                    <>
                        <TextButton onClick={onClose}>{t('actions.cancel')}</TextButton>
                        <TextButton type="submit" disabled={pending || !trimmed}>
                            {t('actions.save')}
                        </TextButton>
                    </>
                }
            >
                <NameField value={name} disabled={pending} onChange={setName} />
                <PermissionList
                    name={session.name}
                    permissions={permissions}
                    held={session.permissions}
                    mine={mine}
                    disabled={pending}
                    onChange={setPermissions}
                />
                {session.current && (
                    <Note icon={InfoOutlineIcon} hint={t(`connections.thisDeviceHint.${mode}`)}>
                        {t('connections.thisDevice')}
                    </Note>
                )}
                {leaves ? (
                    <TextButton
                        variant="danger"
                        className={styles.apart}
                        disabled={pending}
                        onClick={() => setLeaving(true)}
                    >
                        <Icon icon={LogoutIcon} />
                        {t('about.leave')}
                    </TextButton>
                ) : (
                    <TextButton
                        variant="danger"
                        className={styles.apart}
                        disabled={pending}
                        onClick={() => setConfirming(true)}
                    >
                        <Icon icon={LinkOffIcon} />
                        {t('connections.revoke')}
                    </TextButton>
                )}
                {(update.error || revoke.error) && (
                    <p className={styles.error}>{errorMessage(update.error ?? revoke.error, t)}</p>
                )}
            </Dialog>
            {confirming && (
                <ConfirmDialog
                    title={t('connections.revoke')}
                    question={t(`connections.revokeConfirm.${mode}`, { name: session.name })}
                    onConfirm={() => {
                        setConfirming(false);
                        revoke.mutate(session.id, { onSuccess: onClose });
                    }}
                    onClose={() => setConfirming(false)}
                />
            )}
            {leaving && <LeaveDialog onClose={() => setLeaving(false)} onLeft={onClose} />}
        </>
    );
}

export type ConnectionsDialogProps = {
    // What to show in place of whatever is open over the list.
    asked?: AskedToShow;
    onClose(): void;
};

type Opened = { request: string } | { session: string };

// The devices: those that ask to be let in and those that were, as the player's
// options page lists them. For a session that manages connections; what is done
// here is done at once.
export function ConnectionsDialog({ asked, onClose }: ConnectionsDialogProps) {
    const { t } = useTranslation();
    const mode = useAccessMode();
    const { data: connections, error, refetch } = useConnections({ live: true });
    const mine = useSettings().data?.permissions;
    const endAll = useEndAllSessions();
    const toast = useToast();
    const showError = useErrorToast();
    const requests = useRef<HTMLDivElement>(null);
    const [opened, setOpened] = useState<Opened>();
    const [confirming, setConfirming] = useState(false);
    const sessionsId = useId();
    // A device that is gone, let in, turned away or revoked elsewhere, closes its dialog.
    const openedRequest =
        opened && 'request' in opened
            ? connections?.requests.find(row => row.id === opened.request && !row.allowed)
            : undefined;
    const openedSession =
        opened && 'session' in opened ? connections?.sessions.find(row => row.id === opened.session) : undefined;
    const closeOpened = () => setOpened(undefined);

    // Another device's dialog would pass for that of the one asked for. The dialog of
    // that one stays, with what was typed in it.
    const [answered, setAnswered] = useState(asked);
    if (asked !== answered) {
        setAnswered(asked);
        setConfirming(false);
        if (!openedRequest || openedRequest.id !== asked?.requestId) closeOpened();
    }

    const showRequest = useEffectEvent((id: string, { data, error }: Awaited<ReturnType<typeof refetch>>) => {
        const row = data?.requests.find(request => request.id === id);
        if (error) showError(error);
        else if (!row) toast.show(t('connections.requestGone'));
        else if (!row.allowed && !openedRequest && !openedSession && !confirming)
            afterBacks(() => setOpened({ request: id }));
    });

    // The list at hand may be older than the request, so the player is asked anew.
    useEffect(() => {
        if (!asked) return;
        requests.current?.scrollIntoView({ block: 'nearest' });
        const { requestId } = asked;
        if (!requestId) return;
        let left = false;
        void (async () => {
            let result = await refetch();
            // Another refetch took its place.
            while (result.isFetching && !left) result = await refetch({ cancelRefetch: false });
            if (!left) showRequest(requestId, result);
        })();
        return () => {
            left = true;
        };
    }, [asked, refetch]);

    return (
        <>
            <Dialog
                open
                className={styles.dialog}
                title={t('connections.title')}
                titleAction={
                    <Menu
                        title={t('connections.more')}
                        icon={MoreVertIcon}
                        placement="below"
                        disabled={!connections || endAll.isPending}
                        items={[{ label: t('connections.endAll'), onSelect: () => setConfirming(true) }]}
                    />
                }
                onClose={onClose}
                actions={<TextButton onClick={onClose}>{t('actions.close')}</TextButton>}
            >
                {error && !connections && <p className={styles.error}>{errorMessage(error, t)}</p>}
                {connections && mine && (
                    <>
                        <div ref={requests}>
                            {connections.requests.length ? (
                                <ul className={styles.requests} aria-label={t('connections.requests')}>
                                    {connections.requests.map(request => (
                                        <RequestItem
                                            key={request.id}
                                            request={request}
                                            onOpen={() => setOpened({ request: request.id })}
                                        />
                                    ))}
                                </ul>
                            ) : (
                                <p className={styles.empty}>{t('connections.noRequests')}</p>
                            )}
                        </div>
                        <h3 id={sessionsId} className={styles.heading}>
                            {details(t('connections.sessions'), String(connections.sessions.length))}
                        </h3>
                        <ul className={styles.sessions} aria-labelledby={sessionsId}>
                            {connections.sessions.map(session => (
                                <SessionItem
                                    key={session.id}
                                    session={session}
                                    onOpen={() => setOpened({ session: session.id })}
                                />
                            ))}
                        </ul>
                    </>
                )}
                {endAll.error && <p className={styles.error}>{errorMessage(endAll.error, t)}</p>}
            </Dialog>
            {connections && mine && (
                <>
                    {openedRequest && (
                        <RequestDialog
                            key={openedRequest.id}
                            request={openedRequest}
                            defaults={connections.defaultPermissions}
                            mine={mine}
                            onClose={closeOpened}
                        />
                    )}
                    {openedSession && (
                        <SessionDialog
                            key={openedSession.id}
                            session={openedSession}
                            mine={mine}
                            onClose={closeOpened}
                        />
                    )}
                </>
            )}
            {confirming && (
                <ConfirmDialog
                    title={t('connections.endAll')}
                    question={t(`connections.endAllConfirm.${mode}`)}
                    action={t('connections.end')}
                    onConfirm={() => {
                        setConfirming(false);
                        endAll.mutate(undefined, { onSuccess: onClose });
                    }}
                    onClose={() => setConfirming(false)}
                />
            )}
        </>
    );
}
