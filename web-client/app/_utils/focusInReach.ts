// Focuses the element, once it is in reach if something has it `inert` now, as
// the player's sheet has the screen under it. Returns what calls the wait off.
export function focusInReach(element: HTMLElement): () => void {
    const holder = element.closest('[inert]');
    if (!holder) {
        element.focus();
        return () => {};
    }
    const observer = new MutationObserver(() => {
        if (element.closest('[inert]')) return;
        observer.disconnect();
        element.focus();
    });
    observer.observe(holder, { attributeFilter: ['inert'] });
    return () => observer.disconnect();
}
