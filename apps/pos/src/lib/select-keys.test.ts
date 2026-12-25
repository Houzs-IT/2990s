import { expect, it, vi } from 'vitest';
import { keepListKeys } from './select-keys';

/* A drawer that closes on Escape must not hear the Escape that closes a list open in it:
   it went, and what was typed in it with it. */
it('keeps the keys pressed in an open dropdown list from the page', () => {
  keepListKeys();
  document.body.innerHTML = '<div><select><option>One</option><option>Two</option></select><input></div>';
  const heard = vi.fn();
  window.addEventListener('keydown', heard);
  document.querySelector('div')!.addEventListener('keydown', heard);
  const press = (selector: string) => document.querySelector(selector)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

  press('option');
  expect(heard).not.toHaveBeenCalled();

  press('input');
  press('select');
  expect(heard).toHaveBeenCalledTimes(4);
  window.removeEventListener('keydown', heard);
});
