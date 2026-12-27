import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';

const MODEL = '0f7c1f0e-3f2b-4c55-9a57-0d8c1b2a3d4e';
const FILE = '7b1d9c52-1f0a-4a86-8f8b-2f7f0a9b6c11.jpg';
const HOUZS = 'https://houzs.test/api/scm';
const ORIGINAL = `${HOUZS}/product-models/${MODEL}/photo/product-models%2F${MODEL}%2F${FILE}`;
const SMALL = `https://ours.test/product-photos/640/${MODEL}/${FILE}`;

const load = async (env: Record<string, string> = {}) => {
  for (const [k, v] of Object.entries({ VITE_BACKEND_TARGET: 'houzs', VITE_HOUZS_API_URL: HOUZS, VITE_API_URL: 'https://ours.test', ...env })) vi.stubEnv(k, v);
  vi.resetModules();
  return import('./ProductPhoto');
};
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('a product photo', () => {
  it('is asked for no larger than it is drawn', async () => {
    const { ProductPhoto } = await load();
    const thumb = render(<ProductPhoto src={ORIGINAL} alt="thumb" loading="lazy" />).getByAltText('thumb');
    expect(thumb).toHaveAttribute('src', SMALL);
    expect(thumb).not.toHaveAttribute('srcset');
    expect(thumb).toHaveAttribute('loading', 'lazy');
    // A card on a phone needs more of it: the browser picks.
    const card = render(<ProductPhoto src={ORIGINAL} alt="card" sizes="92vw" />).getByAltText('card');
    expect(card).toHaveAttribute('srcset', `${SMALL} 640w, ${SMALL.replace('/640/', '/1080/')} 1080w`);
    expect(card).toHaveAttribute('sizes', '92vw');
  });

  it('is the one on Houzs when the small one cannot be had, and only then says it failed', async () => {
    const { ProductPhoto } = await load();
    const onError = vi.fn();
    const img = render(<ProductPhoto src={ORIGINAL} alt="card" sizes="92vw" onError={onError} />).getByAltText('card');
    fireEvent.error(img);
    expect(img).toHaveAttribute('src', ORIGINAL);
    expect(img).not.toHaveAttribute('srcset');
    expect(onError).not.toHaveBeenCalled();
    fireEvent.error(img);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('keeps its address when it is any other picture, or there is nowhere to ask', async () => {
    const { photoAt } = await load();
    for (const url of [
      '/imagery/sofa.jpg', 'data:image/png;base64,AA', `${HOUZS}/maintenance-config/sofa-compartments/1A/photo/x.jpg`,
      ORIGINAL.replace(HOUZS, 'https://elsewhere.test'), `${HOUZS}/product-models/${MODEL}/photo/product-models%2Fanother%2F${FILE}`,
    ]) expect(photoAt(640, url)).toBe(url);
    expect((await load({ VITE_API_URL: '' })).photoAt(640, ORIGINAL)).toBe(ORIGINAL);
    expect((await load({ VITE_BACKEND_TARGET: '2990' })).photoAt(640, ORIGINAL)).toBe(ORIGINAL);
  });
});
