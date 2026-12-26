'use client';

import { useAbout, type About, type PluginUpdate } from '@/app/_api/about';
import { useOwnAccess, useOwnSession } from '@/app/_api/access';
import { accessRequest } from '@/app/_api/accessRequest';
import { useConnections, useWaitingRequests } from '@/app/_api/connections';
import { useAccessState, useTransport } from '@/app/_api/helpers/transport';
import { useSettings } from '@/app/_api/settings';
import { usePersistedState } from '@/app/_hooks/usePersistedState';
import { disconnect, useAppFeature, useAppPlayerForms, useAppPlayerIcon } from '@/app/_utils/androidApp';
import ArrowUpwardIcon from '@iconify-icons/material-symbols/arrow-upward';
import BedOutlineIcon from '@iconify-icons/material-symbols/bed-outline';
import ChevronRightIcon from '@iconify-icons/material-symbols/chevron-right';
import CloseIcon from '@iconify-icons/material-symbols/close';
import ComputerOutlineIcon from '@iconify-icons/material-symbols/computer-outline';
import CookingOutlineIcon from '@iconify-icons/material-symbols/cooking-outline';
import DeskIcon from '@iconify-icons/material-symbols/desk';
import DesktopWindowsOutlineIcon from '@iconify-icons/material-symbols/desktop-windows-outline';
import DevicesOutlineIcon from '@iconify-icons/material-symbols/devices-outline';
import DnsOutlineIcon from '@iconify-icons/material-symbols/dns-outline';
import ExtensionOutlineIcon from '@iconify-icons/material-symbols/extension-outline';
import GarageHomeOutlineIcon from '@iconify-icons/material-symbols/garage-home-outline';
import HeadphonesOutlineIcon from '@iconify-icons/material-symbols/headphones-outline';
import HomeOutlineIcon from '@iconify-icons/material-symbols/home-outline';
import LanOutlineIcon from '@iconify-icons/material-symbols/lan-outline';
import LiveTvOutlineIcon from '@iconify-icons/material-symbols/live-tv-outline';
import LockOutlineIcon from '@iconify-icons/material-symbols/lock-outline';
import LoginIcon from '@iconify-icons/material-symbols/login';
import LogoutIcon from '@iconify-icons/material-symbols/logout';
import MoreVertIcon from '@iconify-icons/material-symbols/more-vert';
import MusicNoteIcon from '@iconify-icons/material-symbols/music-note';
import PlayCircleOutlineIcon from '@iconify-icons/material-symbols/play-circle-outline';
import SpeakerOutlineIcon from '@iconify-icons/material-symbols/speaker-outline';
import WeekendOutlineIcon from '@iconify-icons/material-symbols/weekend-outline';
import clsx from 'clsx';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { connectionsDialog } from '../access/connectionsDialogState';
import { LeaveDialog } from '../access/LeaveDialog';
import { IconButton, TextButton } from '../buttons';
import textButtonStyles from '../buttons/TextButton.module.scss';
import { CopyValue, useCopy } from '../clipboard';
import { Dialog } from '../dialogs';
import { appSymbolPlay, appSymbolWaves, Icon, type IconSvg } from '../icons';
import { Menu, type MenuItem } from '../menus';
import { useDrawer } from './Drawer';
import styles from './PlayerCard.module.scss';

const sourceUrl = 'https://github.com/tarcode-apps/AIMPRemoteControl';
// The build writes it beside the bundles whose licenses it collects.
const licensesUrl = '/_next/static/third-party-licenses.txt';
const releasePage = (version: string) => `${sourceUrl}/releases/tag/plugin-v${encodeURIComponent(version)}`;

const parseSkippedUpdate = (stored: unknown) => (typeof stored === 'string' ? stored : undefined);

// The icons a player may have in the Android app's list of players, by the names
// the app tells them by (docs/android-bridge.md), drawn as they are there. An
// app newer than the client may name one that is not here.
const playerIcons = new Map<string, IconSvg>([
    ['desktop', DesktopWindowsOutlineIcon],
    ['laptop', ComputerOutlineIcon],
    ['livingRoom', WeekendOutlineIcon],
    ['study', DeskIcon],
    ['bedroom', BedOutlineIcon],
    ['kitchen', CookingOutlineIcon],
    ['garage', GarageHomeOutlineIcon],
    ['home', HomeOutlineIcon],
    ['speaker', SpeakerOutlineIcon],
    ['tv', LiveTvOutlineIcon],
    ['headphones', HeadphonesOutlineIcon],
    ['music', MusicNoteIcon],
]);

// The player under control, at the top of the sidebar; it opens what is known of it.
// In the Android app, which keeps several players and is connected to one of them,
// the card has the button that leaves this one, and the icon the player has in
// the app's list in place of the logo. A dot on the icon and a notice in what it
// opens tell of a newer plugin, until the version is skipped, and of devices that
// wait to be let in, where this one manages connections.
export function PlayerCard() {
    const { t } = useTranslation();
    const about = useAbout();
    const [open, setOpen] = useState(false);
    const canDisconnect = useAppFeature('disconnect');
    const playerIcon = playerIcons.get(useAppPlayerIcon() ?? '');
    const [skippedUpdate, setSkippedUpdate] = usePersistedState('about.skippedUpdate', '', parseSkippedUpdate);
    const pluginUpdate = about?.pluginUpdate;
    const update = pluginUpdate && pluginUpdate.version !== skippedUpdate ? pluginUpdate : undefined;
    const managesConnections = useSettings().data?.permissions.manageConnections === true;
    const waitingRequests = useWaitingRequests();
    // What the stream told a session that has since lost the permission is not shown.
    const waiting = managesConnections ? waitingRequests.length : 0;
    const badge = clsx(styles.badge, useDrawer().opened && styles.shown);

    return (
        <div className={styles.header} data-row>
            <div className={styles.card}>
                <button
                    type="button"
                    className={styles.about}
                    disabled={!about}
                    data-pressable
                    onClick={() => setOpen(true)}
                >
                    <span className={styles.icon}>
                        {playerIcon ? <Icon icon={playerIcon} /> : <LogoIcon />}
                        {waiting > 0 ? (
                            <span
                                key="waiting"
                                className={badge}
                                role="img"
                                title={t('about.waitingRequests', { count: waiting })}
                            />
                        ) : (
                            update && (
                                <span key="update" className={badge} role="img" title={t('about.updateAvailable')} />
                            )
                        )}
                    </span>
                    <span className={styles.text}>
                        <span className={styles.name}>{about?.name || t('app.name')}</span>
                        {about && <span className={styles.details}>AIMP {about.aimpVersion}</span>}
                    </span>
                </button>
                {canDisconnect && (
                    <IconButton title={t('nav.disconnect')} className={styles.disconnect} onClick={disconnect}>
                        <Icon icon={CloseIcon} />
                    </IconButton>
                )}
            </div>
            {open && about && (
                <AboutDialog
                    about={about}
                    icon={playerIcon}
                    update={update}
                    managesConnections={managesConnections}
                    waiting={waiting}
                    onSkipUpdate={() => update && setSkippedUpdate(update.version)}
                    onClose={() => setOpen(false)}
                />
            )}
        </div>
    );
}

// The logo of public/logo.svg in one colour, the size of an icon: its play sign
// and waves cut out of the disc, as the filled icons of the rows below draw.
function LogoIcon() {
    const mask = useId();
    return (
        <svg className={styles.logo} viewBox="-16 -16 288 288" aria-hidden="true">
            <mask id={mask}>
                <rect x="-16" y="-16" width="288" height="288" fill="white" />
                <path d={appSymbolPlay} stroke="black" strokeWidth="14" strokeLinejoin="round" />
                <path d={appSymbolWaves} fill="none" stroke="black" strokeWidth="20" strokeLinecap="round" />
            </mask>
            <circle cx="128" cy="128" r="128" fill="currentColor" mask={`url(#${mask})`} />
        </svg>
    );
}

// Whether the host is the one the page is loaded from, which the address shows.
function isPageHost(host: string) {
    return host.toLowerCase() === location.hostname.replace(/^\[|\]$/g, '').toLowerCase();
}

// "3 December", with the year when it is not this one.
function formatDay(day: string, language: string) {
    const [year, month, date] = day.split('-').map(Number);
    return new Intl.DateTimeFormat(language, {
        day: 'numeric',
        month: 'long',
        year: year === new Date().getFullYear() ? undefined : 'numeric',
        timeZone: 'UTC',
    }).format(Date.UTC(year, month - 1, date));
}

// The newer plugin, at the top of what is known of the player, in the layout of
// the rows below it.
function UpdateBanner({ update, onSkip }: { update: PluginUpdate; onSkip(): void }) {
    const { t, i18n } = useTranslation();
    const titleId = useId();
    return (
        <section className={styles.update} aria-labelledby={titleId}>
            <div className={styles.fact}>
                <Icon icon={ArrowUpwardIcon} className={styles.updateIcon} />
                <p className={styles.term}>
                    {update.published
                        ? t('about.updatePublished', { date: formatDay(update.published, i18n.language) })
                        : t('about.updateLabel')}
                </p>
                <h3 id={titleId} className={styles.updateTitle}>
                    {t('about.updateTitle', { version: update.version })}
                </h3>
            </div>
            <div className={styles.updateActions}>
                <TextButton onClick={onSkip}>{t('about.skipUpdate')}</TextButton>
                <a
                    className={textButtonStyles.textButton}
                    href={releasePage(update.version)}
                    target="_blank"
                    rel="noreferrer"
                >
                    {t('about.whatsNew')}
                </a>
            </div>
        </section>
    );
}

// A row of what is known of the player: an icon, a term and its value, and what
// can be done about it at the end.
// A click on the value copies it.
function Fact({ icon, term, end, children }: { icon: IconSvg; term: string; end?: ReactNode; children: string }) {
    const { t } = useTranslation();
    const copy = useCopy();
    return (
        <div className={styles.fact}>
            <Icon icon={icon} className={styles.factIcon} />
            <dt className={styles.term}>{term}</dt>
            <dd className={styles.definition}>
                <CopyValue title={t('clipboard.copy')} onClick={() => copy(children)}>
                    {children}
                </CopyValue>
            </dd>
            {end && <div className={styles.factEnd}>{end}</div>}
        </div>
    );
}

// The devices, in a row of the facts that opens them, with the requests that wait.
function DevicesFact({ waiting, onOpen }: { waiting: number; onOpen(): void }) {
    const { t } = useTranslation();
    const sessions = useConnections().data?.sessions.length;
    return (
        <button type="button" className={clsx(styles.fact, styles.factButton)} data-pressable onClick={onOpen}>
            <Icon icon={DevicesOutlineIcon} className={styles.factIcon} />
            <span className={styles.term}>{t('about.connections')}</span>
            <span className={styles.definition}>
                {sessions === undefined ? '\u00a0' : t('about.connected', { count: sessions })}
            </span>
            {waiting > 0 && <span className={styles.waiting}>{t('about.waitingBadge', { count: waiting })}</span>}
            <span className={styles.factEnd}>
                <Icon icon={ChevronRightIcon} />
            </span>
        </button>
    );
}

function AboutDialog({
    about,
    icon,
    update,
    managesConnections,
    waiting,
    onSkipUpdate,
    onClose,
}: {
    about: About;
    icon?: IconSvg;
    update?: PluginUpdate;
    managesConnections: boolean;
    waiting: number;
    onSkipUpdate(): void;
    onClose(): void;
}) {
    const { t } = useTranslation();
    // The page's own access; none in the Android app, which holds the player's and
    // asks for it itself.
    const access = useAccessState();
    const appAsks = useTransport()?.requestAccess;
    const appSession = useOwnAccess(appAsks !== undefined).data?.session;
    const ownSession = useOwnSession();
    const [leaving, setLeaving] = useState(false);
    const showConnections = connectionsDialog.open;
    // The other form of the address, where the app tells it.
    const forms = useAppPlayerForms();
    const ip = forms?.ip && !isPageHost(forms.ip) ? forms.ip : undefined;
    const dns = forms?.dns && !isPageHost(forms.dns) ? forms.dns : undefined;
    // What the device does with its own access: one with a session ends it, and one
    // the open player answers as anyone may ask for a session of its own.
    // The request is the page's, whatever is on the screen: it shows in a dialog of
    // its own, over this one.
    const accessItems: MenuItem[] = [
        ...(ownSession ? [{ label: t('about.leave'), icon: LogoutIcon, onSelect: () => setLeaving(true) }] : []),
        ...(access && !access.session
            ? [{ label: t('about.askForAccess'), icon: LoginIcon, onSelect: accessRequest.open }]
            : []),
        ...(appAsks && appSession === null
            ? [{ label: t('about.askForAccess'), icon: LoginIcon, onSelect: appAsks }]
            : []),
    ];
    return (
        <>
            <Dialog
                open
                compact
                className={styles.dialog}
                icon={<span className={styles.dialogIcon}>{icon ? <Icon icon={icon} /> : <LogoIcon />}</span>}
                title={about.name || t('app.name')}
                subtitle={location.host}
                titleAction={
                    accessItems.length > 0 && (
                        <Menu title={t('about.more')} icon={MoreVertIcon} items={accessItems} placement="below" />
                    )
                }
                onClose={onClose}
                header={update && <UpdateBanner update={update} onSkip={onSkipUpdate} />}
                actionsStart={
                    <p className={styles.links}>
                        <a href={sourceUrl} target="_blank" rel="noreferrer">
                            {t('about.source')}
                        </a>
                        <a href={licensesUrl} target="_blank">
                            {t('about.licenses')}
                        </a>
                    </p>
                }
                actions={<TextButton onClick={onClose}>{t('actions.close')}</TextButton>}
            >
                <dl className={styles.facts}>
                    {ip && (
                        <Fact icon={LanOutlineIcon} term="IP">
                            {ip}
                        </Fact>
                    )}
                    {dns && (
                        <Fact icon={DnsOutlineIcon} term="DNS">
                            {dns}
                        </Fact>
                    )}
                    <Fact icon={PlayCircleOutlineIcon} term="AIMP">
                        {about.aimpVersion}
                    </Fact>
                    <Fact icon={ExtensionOutlineIcon} term={t('about.plugin')}>
                        {about.pluginVersion}
                    </Fact>
                    {about.access && (
                        <Fact icon={LockOutlineIcon} term={t('about.access')}>
                            {t(`about.accessMode.${about.access}`)}
                        </Fact>
                    )}
                </dl>
                {managesConnections && <DevicesFact waiting={waiting} onOpen={showConnections} />}
            </Dialog>
            {leaving && <LeaveDialog onClose={() => setLeaving(false)} onLeft={onClose} />}
        </>
    );
}
