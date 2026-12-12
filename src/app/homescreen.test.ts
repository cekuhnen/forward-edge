import { describe, expect, it } from 'vitest';
import { needsTurn } from './orientation';
import manifestText from '../../public/manifest.webmanifest?raw';
import html from '../../index.html?raw';

// the icons as data URLs, by their path under public/
const ICONS = Object.fromEntries(
  Object.entries(import.meta.glob('../../public/icons/*.png', { query: '?inline', import: 'default', eager: true }) as Record<string, string>).map(([k, v]) => [k.replace('../../public/', ''), v]),
);

/** Width and height of a PNG under public/, from its header. */
function pngSize(path: string): [number, number] {
  const url = ICONS[path];
  expect(url, path).toBeDefined();
  const b = Uint8Array.from(atob(url.split(',')[1]), (c) => c.charCodeAt(0));
  expect(String.fromCharCode(b[1], b[2], b[3])).toBe('PNG');
  const v = new DataView(b.buffer);
  return [v.getUint32(16), v.getUint32(20)];
}

describe('home screen (iPad route 3)', () => {
  it('has a manifest for fullscreen landscape with icons that exist at their sizes', () => {
    const m = JSON.parse(manifestText);
    expect(m.display).toBe('fullscreen');
    expect(m.orientation).toBe('landscape');
    expect(m.start_url).toBe('./');
    for (const icon of m.icons) {
      const [w, h] = pngSize(icon.src);
      expect(`${w}x${h}`).toBe(icon.sizes);
    }
  });

  it('links the manifest and the iPad icon from the page', () => {
    expect(html).toContain('rel="manifest" href="./manifest.webmanifest"');
    expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
    const touch = html.match(/rel="apple-touch-icon" href="\.\/([^"]+)"/)![1];
    expect(pngSize(touch)).toEqual([180, 180]);
  });

  it('waits for an upright tablet to be turned, but not for a tall desktop window', () => {
    expect(needsTurn(820, 1180, true)).toBe(true);
    expect(needsTurn(1180, 820, true)).toBe(false);
    expect(needsTurn(800, 1200, false)).toBe(false);
  });
});
