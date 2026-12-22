import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import type { StoryContent, StoryItem } from './story-model';

vi.mock('../../lib/product-story-api', () => ({
  ACCEPT: 'image/jpeg', mediaUrl: (m: { key: string }) => `/${m.key}`,
  uploadMedia: async (f: File) => ({ key: f.name, kind: 'image' }),
}));

import { ItemEditor } from './ItemEditor';
import { arrange, coverOf, emptyContent } from './story-model';

const item = (id: string): StoryItem => ({ id, name: id, h: '', t: 'Words', f: '', two: false, b1: '', b2: '', m: null, p1: null });
let now: StoryContent;
const Desk = () => {
  const [c, setC] = useState<StoryContent>({ ...emptyContent(), items: [item('About'), item('Featured')] });
  const [cur, setCur] = useState('About');
  now = c;
  return (
    <>
      {c.items.map((x) => <button key={x.id} type="button" onClick={() => setCur(x.id)}>open {x.id}</button>)}
      <ItemEditor key={cur} item={c.items.find((x) => x.id === cur)!} content={c} series={2} change={(f) => setC(f)} first last onMove={() => {}} onRemove={() => {}} busy={false} onBusy={() => {}} onError={() => {}} />
    </>
  );
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const open = (id: string) => { press(`open ${id}`); press('Photo / Video'); };
const upload = async (name: string, count: number) => {
  fireEvent.change(screen.getByLabelText('Upload photo or video', { selector: 'input' }), { target: { files: [new File(['x'], name, { type: 'image/jpeg' })] } });
  await vi.waitFor(() => expect(now.photos).toHaveLength(count));
};
const chosen = () => now.items.map((x) => x.m?.key ?? null);
afterEach(cleanup);

it('keeps each item’s photos apart: seen, chosen and deleted on that item only', async () => {
  render(<Desk />);
  open('About'); await upload('a.jpg', 1);
  expect(chosen()).toEqual(['a.jpg', null]);

  open('Featured');
  expect(screen.getByText('No photos for this item yet.')).toBeInTheDocument();
  expect(document.querySelector('img')).toBeNull();
  await upload('b.jpg', 2); await upload('c.jpg', 3);
  expect(chosen()).toEqual(['a.jpg', 'c.jpg']);
  expect(screen.getAllByRole('button', { name: /^Photo \d/ })).toHaveLength(2);

  press('Photo 1');
  expect(chosen()).toEqual(['a.jpg', 'b.jpg']);
  press('Delete Photo 1');
  expect(chosen()).toEqual(['a.jpg', 'c.jpg']);
  press('Undo');
  expect(chosen()).toEqual(['a.jpg', 'b.jpg']);
  expect(now.photos).toHaveLength(3);
  press('Delete Photo 1'); press('Delete Photo 1');
  expect(chosen()).toEqual(['a.jpg', null]);

  open('About');
  expect(screen.getByRole('button', { name: 'Photo 1' })).toHaveAttribute('aria-pressed', 'true');
}, 20_000);

it('can use a photo of another item, and deleting it here leaves it there', async () => {
  render(<Desk />);
  open('About'); await upload('a.jpg', 1);
  open('Featured'); press('Use a photo already in this product (1)'); press('Photo');
  expect(chosen()).toEqual(['a.jpg', 'a.jpg']);
  press('Delete Photo 1');
  expect(chosen()).toEqual(['a.jpg', null]);
  expect(now.photos.map((m) => m.key)).toEqual(['a.jpg']);
});

it('puts back the main photo when its delete is undone', async () => {
  render(<Desk />);
  open('About'); await upload('a.jpg', 1);
  press('Make this the main photo');
  press('Delete Main photo');
  expect([now.hero, now.photos.length, ...chosen()]).toEqual([null, 0, null, null]);
  press('Undo');
  expect([now.hero?.key, now.photos.length, ...chosen()]).toEqual(['a.jpg', 1, 'a.jpg', null]);
});

it('opens the story with the main photo, or the first photo an item uses', () => {
  const a = { key: 'a', kind: 'image' as const }, b = { key: 'b', kind: 'image' as const };
  const c = { ...emptyContent(), items: [{ ...item('x'), m: a }, { ...item('y'), m: b }] };
  expect(coverOf(c)).toBe(a);
  expect(coverOf({ ...c, hero: b })).toBe(b);
  expect(arrange(c).map((e) => e.lay)).toEqual(['text', 'left']);
});
