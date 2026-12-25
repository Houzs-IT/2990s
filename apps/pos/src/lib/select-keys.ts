/** The keys pressed in an open dropdown list are the list's own, as they were when the
 *  browser drew it: Escape closes the list, not the drawer under it. Now that select.css
 *  draws it, the list is part of the page and its keys would reach the page's listeners.
 *  Choosing, typing to find and closing are the browser's work and do not wait for them. */
export function keepListKeys(): void {
  const keep = (event: Event) => { if (event.target instanceof HTMLOptionElement) event.stopPropagation(); };
  for (const type of ['keydown', 'keypress', 'keyup']) window.addEventListener(type, keep, true);
}
