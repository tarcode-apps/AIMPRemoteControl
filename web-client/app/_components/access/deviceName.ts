import type { TFunction } from 'i18next';

// The first that the browser's own description of itself has: the later ones
// name themselves in the descriptions of those built on them.
const browsers: readonly (readonly [RegExp, string])[] = [
    [/\bEdg(e|A|iOS)?\//, 'Edge'],
    [/\bOPR\//, 'Opera'],
    [/\bYaBrowser\//, 'Yandex Browser'],
    [/\bSamsungBrowser\//, 'Samsung Internet'],
    [/\bVivaldi\//, 'Vivaldi'],
    [/\b(Firefox|FxiOS)\//, 'Firefox'],
    // A Chrome without a window calls itself HeadlessChrome.
    [/(Chrome|CriOS)\//, 'Chrome'],
    [/\bSafari\//, 'Safari'],
];

const systems: readonly (readonly [RegExp, string])[] = [
    [/\bAndroid\b/, 'Android'],
    [/\biPhone\b/, 'iPhone'],
    [/\biPad\b/, 'iPad'],
    [/\bWindows\b/, 'Windows'],
    [/\bCrOS\b/, 'ChromeOS'],
    [/\bMac OS X\b/, 'macOS'],
    [/\bLinux\b/, 'Linux'],
];

// An address as the lists show it: with the name a request came through, when
// that is none of the computer's.
export const addressThrough = (t: TFunction, address: string, host: string | null) =>
    host ? t('access.addressVia', { address, host }) : address;

const named = (names: readonly (readonly [RegExp, string])[], description: string) =>
    names.find(([pattern]) => pattern.test(description))?.[1];

// The name a browser asks for access under until the user gives it another: what
// it is and the system it runs on, as far as it tells. The player's list tells
// devices apart by it.
export function defaultDeviceName(t: TFunction): string {
    const description = typeof navigator === 'undefined' ? '' : navigator.userAgent;
    const browser = named(browsers, description) ?? t('access.browser');
    const system = named(systems, description);
    return system ? t('access.defaultName', { browser, system }) : browser;
}
