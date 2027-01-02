// Marks the button of a row's menu: a row may have other buttons with menus.
export const rowMenuMark = { 'data-row-menu': true } as const;

export function rowMenuOf(row: Element | null | undefined): HTMLElement | null {
    return row?.querySelector<HTMLElement>('[data-row-menu]') ?? null;
}

// Presses the button of a menu for the key that asks for one; false where there
// is no button to press. The browser has a menu of its own for the key:
// Shift+F10 brings it as it goes down, which is prevented here, and the Menu key
// as it is let go, so the next one the browser asks for is held back, unless
// another press comes first.
export function openMenuByKey(
    event: Pick<KeyboardEvent, 'preventDefault'>,
    opener: HTMLElement | null | undefined,
): boolean {
    if (!opener || opener.matches(':disabled')) return false;
    event.preventDefault();
    opener.click();
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    window.addEventListener(
        'contextmenu',
        asked => {
            asked.preventDefault();
            controller.abort();
        },
        options,
    );
    // A held key repeats itself before it is let go.
    window.addEventListener('keydown', pressed => !pressed.repeat && controller.abort(), options);
    window.addEventListener('pointerdown', () => controller.abort(), options);
    return true;
}
