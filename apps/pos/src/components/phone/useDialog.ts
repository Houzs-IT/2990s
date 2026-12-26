import { useEffect, useLayoutEffect, useRef, type MouseEvent, type PointerEvent, type SyntheticEvent } from 'react';

/** On the dim around the window, which counts as the <dialog> itself, as its padding does. */
const onDim = (e: MouseEvent<HTMLDialogElement>): boolean => {
  if (e.target !== e.currentTarget) return false;
  const box = e.currentTarget.getBoundingClientRect();
  return e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom;
};

/**
 * Opens a <dialog> over the page for as long as it is on the screen. The browser puts it
 * above everything (no animated parent can catch it), keeps the focus inside and gives it
 * back after. It closes by a tap on the dim, Escape, or Android's Back.
 *
 * Spread what it returns on the <dialog>. The page behind stands still while one is open:
 * see `dialog[data-phone-window]` in main.css.
 */
export function useDialog(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  const fromDim = useRef(false);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
    dialog.focus(); // the window, not a field in it: no keyboard comes up by itself
    return () => dialog.close?.();
  }, []);

  // The keyboard lies over the page, so the window moves up by its height.
  useEffect(() => {
    const dialog = ref.current!;
    const view = window.visualViewport;
    if (!view) return;
    const lift = () => {
      const covered = view.scale > 1.01 ? 0 : document.documentElement.clientHeight - view.height - view.offsetTop;
      dialog.style.setProperty('--keyboard', `${Math.max(0, Math.round(covered))}px`);
      dialog.toggleAttribute('data-keyboard', covered > 60);
    };
    lift();
    view.addEventListener('resize', lift);
    view.addEventListener('scroll', lift);
    return () => {
      view.removeEventListener('resize', lift);
      view.removeEventListener('scroll', lift);
    };
  }, []);

  return {
    ref,
    tabIndex: -1,
    'data-phone-window': '',
    // A file picker or a list inside sends the same event up when it is dismissed.
    onCancel: (e: SyntheticEvent<HTMLDialogElement>) => {
      if (e.target !== e.currentTarget) return;
      e.preventDefault();
      onClose();
    },
    // The browser closed it by itself (a second Escape).
    onClose: (e: SyntheticEvent<HTMLDialogElement>) => {
      if (e.target === e.currentTarget && !e.currentTarget.open) onClose();
    },
    // A drag that began inside and ends on the dim does not close it.
    onPointerDown: (e: PointerEvent<HTMLDialogElement>) => { fromDim.current = onDim(e); },
    onClick: (e: MouseEvent<HTMLDialogElement>) => { if (fromDim.current && onDim(e)) onClose(); },
  };
}
