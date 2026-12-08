'use client';

import { useAbout, type About } from '@/app/_api/about';
import { disconnect, useAppFeature, useAppPlayerForms, useAppPlayerIcon } from '@/app/_utils/androidApp';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import BedOutlineIcon from '~icons/material-symbols/bed-outline';
import CloseIcon from '~icons/material-symbols/close';
import ComputerOutlineIcon from '~icons/material-symbols/computer-outline';
import CookingOutlineIcon from '~icons/material-symbols/cooking-outline';
import DeskIcon from '~icons/material-symbols/desk';
import DesktopWindowsOutlineIcon from '~icons/material-symbols/desktop-windows-outline';
import GarageHomeOutlineIcon from '~icons/material-symbols/garage-home-outline';
import HeadphonesOutlineIcon from '~icons/material-symbols/headphones-outline';
import HomeOutlineIcon from '~icons/material-symbols/home-outline';
import LiveTvOutlineIcon from '~icons/material-symbols/live-tv-outline';
import MusicNoteIcon from '~icons/material-symbols/music-note';
import SpeakerOutlineIcon from '~icons/material-symbols/speaker-outline';
import WeekendOutlineIcon from '~icons/material-symbols/weekend-outline';
import { IconButton, TextButton } from '../buttons';
import { Dialog } from '../dialogs';
import { appSymbolPlay, appSymbolWaves, Icon, type IconSvg } from '../icons';
import styles from './PlayerCard.module.scss';

const sourceUrl = 'https://github.com/tarcode-apps/AIMPRemoteControl';
// The build writes it beside the bundles whose licenses it collects.
const licensesUrl = '/_next/static/third-party-licenses.txt';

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
// the app's list in place of the logo.
export function PlayerCard() {
    const { t } = useTranslation();
    const about = useAbout();
    const [open, setOpen] = useState(false);
    const canDisconnect = useAppFeature('disconnect');
    const playerIcon = playerIcons.get(useAppPlayerIcon() ?? '');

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
                    {playerIcon ? <Icon icon={playerIcon} /> : <LogoIcon />}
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
            {open && about && <AboutDialog about={about} onClose={() => setOpen(false)} />}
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

function AboutDialog({ about, onClose }: { about: About; onClose(): void }) {
    const { t } = useTranslation();
    // The other form of the address, where the app tells it.
    const forms = useAppPlayerForms();
    const ip = forms?.ip && !isPageHost(forms.ip) ? forms.ip : undefined;
    const dns = forms?.dns && !isPageHost(forms.dns) ? forms.dns : undefined;
    return (
        <Dialog
            open
            compact
            title={about.name || t('app.name')}
            onClose={onClose}
            actions={<TextButton onClick={onClose}>{t('actions.close')}</TextButton>}
        >
            <dl className={styles.facts}>
                <dt>{t('about.address')}</dt>
                <dd>{location.host}</dd>
                {ip && (
                    <>
                        <dt>IP</dt>
                        <dd>{ip}</dd>
                    </>
                )}
                {dns && (
                    <>
                        <dt>DNS</dt>
                        <dd>{dns}</dd>
                    </>
                )}
                <dt>AIMP</dt>
                <dd>{about.aimpVersion}</dd>
                <dt>{t('about.plugin')}</dt>
                <dd>{about.pluginVersion}</dd>
            </dl>
            <p className={styles.links}>
                <a href={sourceUrl} target="_blank" rel="noreferrer">
                    {t('about.source')}
                </a>
                <a href={licensesUrl} target="_blank">
                    {t('about.licenses')}
                </a>
            </p>
        </Dialog>
    );
}
