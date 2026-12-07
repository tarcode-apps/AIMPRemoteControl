import type { SVGProps } from 'react';

// The play sign and the waves of the logo, in its own units.
export const appSymbolPlay = 'M74,90L132,128L74,166Z';
export const appSymbolWaves = 'M163,96A45,45 0 0 1 163,160M182,77A72,72 0 0 1 182,179';

// The sign of the app's logo (public/logo.svg), drawn as an icon is: in the
// text's colour, and with the margin the Material Symbols keep in their frame.
export function AppSymbolIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="53 42 172 172" width="1.2em" height="1.2em" {...props}>
            <g stroke="currentColor">
                <path d={appSymbolPlay} fill="currentColor" strokeWidth="14" strokeLinejoin="round" />
                <path d={appSymbolWaves} fill="none" strokeWidth="15" strokeLinecap="round" />
            </g>
        </svg>
    );
}
