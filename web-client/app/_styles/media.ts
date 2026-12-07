import breakpoints from './breakpoints.module.scss';

const drawerDockedFrom = Number(breakpoints.drawerDockedFrom);
const playerDockedFrom = Number(breakpoints.playerDockedFrom);
const sidewaysMaxHeight = Number(breakpoints.sidewaysMaxHeight);
const barMergedMinWidth = Number(breakpoints.barMergedMinWidth);

// As the mixins of the same names.
export const media = {
    drawerModal: `(max-width: ${drawerDockedFrom - 1}px), (max-width: ${playerDockedFrom - 1}px) and (max-height: ${sidewaysMaxHeight}px)`,
    drawerDocked: `(min-width: ${drawerDockedFrom}px) and (min-height: ${sidewaysMaxHeight + 1}px), (min-width: ${playerDockedFrom}px)`,
    playerDocked: `(min-width: ${playerDockedFrom}px)`,
    barMerged: `(min-width: ${barMergedMinWidth}px) and (max-width: ${playerDockedFrom - 1}px) and (orientation: landscape) and (max-height: ${sidewaysMaxHeight}px)`,
};
