import breakpoints from './breakpoints.module.scss';

const drawerDockedFrom = Number(breakpoints.drawerDockedFrom);
const playerDockedFrom = Number(breakpoints.playerDockedFrom);
const sidewaysMaxHeight = Number(breakpoints.sidewaysMaxHeight);
const barMergedMinWidth = Number(breakpoints.barMergedMinWidth);
const crampedMaxHeight = Number(breakpoints.crampedMaxHeight);

// As the mixins of the same names.
export const media = {
    drawerModal: `(max-width: ${drawerDockedFrom - 1}px), (max-width: ${playerDockedFrom - 1}px) and (max-height: ${sidewaysMaxHeight}px)`,
    drawerDocked: `(min-width: ${drawerDockedFrom}px) and (min-height: ${sidewaysMaxHeight + 1}px), (min-width: ${playerDockedFrom}px)`,
    playerDocked: `(min-width: ${playerDockedFrom}px)`,
    barMerged: `(min-width: ${barMergedMinWidth}px) and (max-width: ${playerDockedFrom - 1}px) and (orientation: landscape) and (max-height: ${sidewaysMaxHeight}px)`,
    lowAndWide: `(min-width: ${barMergedMinWidth}px) and (max-height: ${sidewaysMaxHeight}px)`,
    cramped: `(max-height: ${crampedMaxHeight}px)`,
    // As low as the mixin low-and-wide tells, and too narrow for it.
    lowAndNarrow: `(max-width: ${barMergedMinWidth - 1}px) and (max-height: ${sidewaysMaxHeight}px)`,
};
