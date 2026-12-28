'use client';

import { useAbout } from '@/app/_api/about';
import { useEffectRanges } from '@/app/_api/effects';
import { errorMessage } from '@/app/_api/helpers/errors';
import {
    playlistItemsQuery,
    usePlaylistOptions,
    usePlaylistPreview,
    useSetPlaylistSettings,
} from '@/app/_api/playlists';
import type { Playlist, PlaylistItem, PlaylistPreviewRow, PlaylistSettings, PlaylistView } from '@/app/_api/types';
import { useDebouncedValue } from '@/app/_hooks/useDebouncedValue';
import { useMediaQuery } from '@/app/_hooks/useMediaQuery';
import { media } from '@/app/_styles/media';
import { formatRate } from '@/app/_utils/format';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Fragment, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TextButton } from '../buttons';
import { Dialog } from '../dialogs';
import dialogStyles from '../dialogs/Dialog.module.scss';
import { Checkbox, Slider } from '../inputs';
import {
    GroupRow,
    ItemRow,
    Switch,
    groupRowHeight,
    oneLineRowHeight,
    thumbnailMargin,
    twoLineRowHeight,
} from '../lists';
import listStyles from '../lists/ListPage.module.scss';
import { TemplateField } from '../templates';
import styles from './PlaylistSettingsDialog.module.scss';

export type PlaylistSettingsDialogProps = {
    playlist: Playlist;
    onClose(): void;
};

// The settings as the dialog holds them until they are saved.
type Draft = Pick<Playlist, 'view' | 'grouping' | 'formatting' | 'playback'>;
type Group = 'view' | 'grouping' | 'formatting';

// The flags of the view in the player's order; one under another takes effect only with it.
type ViewFlag = Exclude<keyof PlaylistView, 'own'>;
const viewFlags: readonly { name: ViewFlag; under?: ViewFlag }[] = [
    { name: 'showExpandButtons' },
    { name: 'showSwitches' },
    { name: 'showDuration' },
    { name: 'showNumbers' },
    { name: 'absoluteNumbers', under: 'showNumbers' },
    { name: 'showMarks' },
    { name: 'showSecondLine' },
    { name: 'showThumbnails', under: 'showSecondLine' },
];

// The room above the rows of a list without headings, so that the first one
// does not stick to the edge.
const previewPadding = 8;
// The preview keeps one height, whatever the settings: that of the most rows a
// view shows, the one-line ones under that room, which fits a heading and three
// as well. Other views show the whole rows that fit.
const previewRows = 4;
const previewHeight = previewPadding + previewRows * oneLineRowHeight;

const differs = (one: unknown, other: unknown) => JSON.stringify(one) !== JSON.stringify(other);

function Flag({
    label,
    checked,
    disabled,
    indent,
    onChange,
}: {
    label: string;
    checked: boolean;
    disabled?: boolean;
    indent?: boolean;
    onChange(checked: boolean): void;
}) {
    return (
        <label className={clsx(dialogStyles.option, disabled && dialogStyles.disabled, indent && styles.indent)}>
            <span className={dialogStyles.label}>{label}</span>
            <Checkbox
                title={label}
                checked={checked}
                disabled={disabled}
                onChange={event => onChange(event.target.checked)}
            />
        </label>
    );
}

// A group of settings under the checkbox that makes it the playlist's own, as in
// the player's own window.
function Section({
    title,
    own,
    onOwn,
    className,
    children,
}: {
    title: string;
    own: boolean;
    onOwn(own: boolean): void;
    className: string;
    children: ReactNode;
}) {
    return (
        <fieldset className={clsx(styles.section, className)} aria-label={title}>
            <label className={clsx(dialogStyles.option, styles.head)}>
                <span className={dialogStyles.label}>{title}</span>
                <Checkbox title={title} checked={own} onChange={event => onOwn(event.target.checked)} />
            </label>
            {children}
        </fieldset>
    );
}

// A track of a playlist that has none: the row needs no more of it than its texts.
const sampleItem = (row: PlaylistPreviewRow, index: number): PlaylistItem => ({
    index,
    displayText: row.displayText,
    secondLine: row.secondLine,
    duration: row.duration,
    size: 0,
    mark: 0,
    rating: 0,
    displayingMark: 0,
    enabled: true,
    dead: false,
    isUrl: false,
    inContainer: false,
    cover: '',
    fileUri: '',
});

const nothing = () => undefined;

// The first rows of the playlist as the settings in the dialog would show them:
// the list's own rows, laid out as the list on the main screen lays them out.
function Preview({
    playlist,
    draft,
    rows,
    items,
}: {
    playlist: Playlist;
    draft: Draft;
    rows: PlaylistPreviewRow[];
    items: PlaylistItem[];
}) {
    const { t } = useTranslation();
    const docked = useMediaQuery(media.drawerDocked);
    const { view, grouping } = draft;
    const rowHeight = view.showSecondLine ? twoLineRowHeight : oneLineRowHeight;
    const above = grouping.enabled ? groupRowHeight : previewPadding;
    const shown = rows.slice(0, Math.floor((previewHeight - above) / rowHeight));

    return (
        <div
            className={styles.preview}
            style={{ height: previewHeight, paddingTop: grouping.enabled ? 0 : previewPadding }}
            role="group"
            aria-label={t('playlistSettings.preview')}
        >
            {grouping.enabled && shown.length > 0 && (
                <div className={styles.previewSlot} style={{ height: groupRowHeight }}>
                    <div className={listStyles.groupRow} style={{ height: groupRowHeight }}>
                        {view.showSwitches && docked && (
                            <span className={listStyles.leading}>
                                <Switch title={t('playlist.groupSwitch')} checked onChange={nothing} />
                            </span>
                        )}
                        <GroupRow
                            group={{
                                index: 0,
                                name: shown[0].group,
                                count: shown.length,
                                enabledCount: shown.length,
                                duration: 0,
                                size: 0,
                                expanded: true,
                                firstPosition: 0,
                            }}
                            expandButtons={view.showExpandButtons}
                            onToggle={nothing}
                        />
                    </div>
                </div>
            )}
            {shown.map((row, index) => (
                <div key={index} className={styles.previewSlot} style={{ height: rowHeight }}>
                    <div
                        className={clsx(listStyles.row, index % 2 === 1 && listStyles.odd)}
                        style={{ height: rowHeight }}
                    >
                        <ItemRow
                            item={
                                items[index]
                                    ? { ...items[index], displayText: row.displayText, secondLine: row.secondLine }
                                    : sampleItem(row, index)
                            }
                            playlistId={playlist.id}
                            revision={playlist.revision}
                            number={index + 1}
                            view={view}
                            docked={docked}
                            thumbnailSize={rowHeight - 2 * thumbnailMargin}
                            widestNumber={`${shown.length}.`}
                            selecting={false}
                            sorting={false}
                            selected={false}
                            onSelect={nothing}
                        />
                    </div>
                </div>
            ))}
        </div>
    );
}

// The playlist's personal settings of the player: three groups, each its own or
// the player's general one, saved together on OK.
export function PlaylistSettingsDialog({ playlist, onClose }: PlaylistSettingsDialogProps) {
    const { t } = useTranslation();
    const options = usePlaylistOptions().data;
    const about = useAbout();
    const save = useSetPlaylistSettings();
    const [draft, setDraft] = useState<Draft>({
        view: playlist.view,
        grouping: playlist.grouping,
        formatting: playlist.formatting,
        playback: playlist.playback,
    });
    const { view, grouping, formatting, playback } = draft;
    const macros = options?.macros ?? [];

    // What the rows would read by the templates in the fields is the player's to
    // say; asked once the typing rests.
    const templates = useDebouncedValue(
        JSON.stringify({
            grouping: { template: grouping.template },
            formatting: { line1: formatting.line1, line2: formatting.line2 },
        }),
        300,
    );
    const preview = usePlaylistPreview(playlist.id, templates, previewRows).data;
    const items = useQuery(playlistItemsQuery(playlist.id, { offset: 0, limit: previewRows })).data?.items ?? [];

    const change = <G extends keyof Draft>(group: G, values: Partial<Draft[G]>) =>
        setDraft(current => ({ ...current, [group]: { ...current[group], ...values } }));
    // A group handed back shows the player's general settings again.
    const setOwn = (group: Group, own: boolean) => change(group, { ...(!own && options?.general[group]), own });

    // An older player has no setting for the thumbnails: it shows them with the second line.
    const thumbnailsFollow = about?.features.thumbnailsSetting === false;
    const setViewFlag = (name: ViewFlag, checked: boolean) =>
        change('view', {
            [name]: checked,
            ...(thumbnailsFollow && name === 'showSecondLine' && { showThumbnails: checked }),
        });

    const submit = () => {
        if (save.isPending) return;
        const settings: PlaylistSettings = { id: playlist.id };
        // A group handed back to the player takes nothing else.
        if (differs(view, playlist.view)) settings.view = view.own ? view : { own: false };
        if (differs(grouping, playlist.grouping)) settings.grouping = grouping.own ? grouping : { own: false };
        if (differs(formatting, playlist.formatting))
            settings.formatting = formatting.own ? formatting : { own: false };
        if (playback.shuffle !== null && playback.shuffle !== playlist.playback.shuffle)
            settings.playback = { shuffle: playback.shuffle };
        if (playback.tempo !== playlist.playback.tempo)
            settings.playback = { ...settings.playback, tempo: playback.tempo };
        if (Object.keys(settings).length === 1) onClose();
        else save.mutate(settings, { onSuccess: onClose });
    };

    // The preview stays in view where that leaves the settings room: above them,
    // or beside them in a low window. Too narrow for that, or with room for one
    // thing alone, the window scrolls it away with them.
    const previewScrolls = useMediaQuery(`${media.lowAndNarrow}, ${media.cramped}`);
    const shownPreview = <Preview playlist={playlist} draft={draft} rows={preview?.items ?? []} items={items} />;

    const groupingOff = !grouping.own || !grouping.enabled;
    // A playlist's tempo goes as far as the tempo of the player's sound, which the player tells.
    const tempoRange = useEffectRanges().data?.tempo;
    const tempoSetting = about?.features.playlistTempo === true && tempoRange !== undefined;
    const setTempo = (tempo: number | null) => change('playback', { tempo });
    // The slider comes up under its checkbox, the last thing of the dialog: it is brought into view.
    const tempoSlider = useRef<HTMLDivElement>(null);
    const setOwnTempo = (own: boolean) => {
        setTempo(own ? 1 : null);
        if (own) requestAnimationFrame(() => tempoSlider.current?.scrollIntoView({ block: 'nearest' }));
    };
    return (
        <Dialog
            open
            className={styles.dialog}
            title={t('playlistSettings.title')}
            subtitle={playlist.name}
            onClose={onClose}
            onSubmit={submit}
            header={previewScrolls ? undefined : shownPreview}
            headerBeside
            actions={
                <>
                    <TextButton onClick={onClose}>{t('actions.cancel')}</TextButton>
                    <TextButton type="submit" disabled={save.isPending}>
                        {t('actions.ok')}
                    </TextButton>
                </>
            }
        >
            {previewScrolls && <div className={styles.scrolled}>{shownPreview}</div>}
            <div className={styles.sections}>
                <Section
                    className={styles.grouping}
                    title={t('playlistSettings.grouping')}
                    own={grouping.own}
                    onOwn={own => setOwn('grouping', own)}
                >
                    <Flag
                        label={t('playlistSettings.groupMode')}
                        checked={grouping.enabled}
                        disabled={!grouping.own}
                        onChange={enabled => change('grouping', { enabled })}
                    />
                    <TemplateField
                        className={clsx(styles.field, styles.indent)}
                        label={t('playlistSettings.groupTemplate')}
                        value={grouping.template}
                        disabled={groupingOff}
                        macros={macros}
                        templates={{ title: t('templates.groupingTemplates'), items: options?.groupingTemplates ?? [] }}
                        onChange={template => change('grouping', { template })}
                    />
                    <Flag
                        label={t('playlistSettings.mergeGroups')}
                        checked={grouping.autoMerge}
                        disabled={groupingOff}
                        onChange={autoMerge => change('grouping', { autoMerge })}
                    />
                    {about?.features.groupAutoCollapse && (
                        <Flag
                            label={t('playlistSettings.collapseGroups')}
                            checked={grouping.autoCollapse}
                            disabled={groupingOff}
                            onChange={autoCollapse => change('grouping', { autoCollapse })}
                        />
                    )}
                </Section>
                <Section
                    className={styles.formatting}
                    title={t('playlistSettings.formatting')}
                    own={formatting.own}
                    onOwn={own => setOwn('formatting', own)}
                >
                    {(['line1', 'line2'] as const).map(line => (
                        <Fragment key={line}>
                            <span className={styles.fieldLabel}>{t(`playlistSettings.${line}`)}</span>
                            <TemplateField
                                className={styles.field}
                                label={t(`playlistSettings.${line}`)}
                                value={formatting[line]}
                                disabled={!formatting.own}
                                macros={macros}
                                onChange={template => change('formatting', { [line]: template })}
                            />
                        </Fragment>
                    ))}
                </Section>
                <Section
                    className={styles.view}
                    title={t('playlistSettings.view')}
                    own={view.own}
                    onOwn={own => setOwn('view', own)}
                >
                    {viewFlags
                        .filter(flag => flag.name !== 'showThumbnails' || !thumbnailsFollow)
                        .map(({ name, under }) => (
                            <Flag
                                key={name}
                                indent={under !== undefined}
                                label={t(`playlistSettings.${name}`)}
                                checked={view[name]}
                                disabled={!view.own || (under !== undefined && !view[under])}
                                onChange={checked => setViewFlag(name, checked)}
                            />
                        ))}
                </Section>
                {/* What the playlist plays by of its own: a shuffle only where the player keeps one
                    for each playlist, a tempo only with a player that takes one. */}
                {(playback.shuffle !== null || tempoSetting) && (
                    <div className={clsx(styles.section, styles.playback)}>
                        {playback.shuffle !== null && (
                            <Flag
                                label={t('playlistSettings.shuffle')}
                                checked={playback.shuffle}
                                onChange={shuffle => change('playback', { shuffle })}
                            />
                        )}
                        {tempoSetting && (
                            <>
                                <Flag
                                    label={t('playlistSettings.ownTempo')}
                                    checked={playback.tempo !== null}
                                    onChange={setOwnTempo}
                                />
                                {playback.tempo !== null && (
                                    <div ref={tempoSlider} className={clsx(styles.tempo, styles.indent)}>
                                        <Slider
                                            title={t('effects.names.tempo')}
                                            value={playback.tempo}
                                            min={tempoRange.min}
                                            max={tempoRange.max}
                                            step={tempoRange.step}
                                            origin={1}
                                            onChange={setTempo}
                                            onCommit={setTempo}
                                            onHold={() => setTempo(1)}
                                        />
                                        <output className={styles.tempoValue}>{formatRate(playback.tempo, t)}</output>
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                )}
            </div>
            {save.error && <p className={styles.error}>{errorMessage(save.error, t)}</p>}
        </Dialog>
    );
}
