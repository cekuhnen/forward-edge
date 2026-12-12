// Painted art that replaces the code drawings. Every picture in the game is drawn by code
// first; set a path here to a PNG under public/ and the game shows the painting instead.
// Paths are relative to the site, so they work locally and on GitHub Pages alike.
//
// Sizes, in logical pixels (paint at 4x for a sharp result, e.g. 104 x 120 for a portrait):
//   portraits  26 x 30 each, transparent or plain background; the game scales them into
//              each place they appear (summary, style page, icons). A logical pixel is
//              1.2x taller than wide on screen, so 26 x 30 shows as a 26 x 36 shape.
//   ceremony   320 x 118: wall, flag, table and the open medal case. Leave the case's velvet
//              empty where CEREMONY_MEDAL and CEREMONY_RIBBON sit: the game draws the medal
//              actually awarded there. Open the ceremony with ?template to see those boxes.
// The cockpit has its own list (ART_IMAGES in cockpitLayout.ts) and uses the same loader.

import type { Style } from '../../sim/scoring';

export const PORTRAIT_IMAGES: Record<Style, string | null> = { regular: null, volunteer: null, hazardous: null };
export const CEREMONY_IMAGE: string | null = null;

/** Where the ceremony scene shows the medal and its ribbon bar, logical pixels. */
export const CEREMONY_MEDAL = { x: 219, y: 22, w: 22, h: 37 };
export const CEREMONY_RIBBON = { x: 220, y: 78, w: 20, h: 7 };
export const CEREMONY_HEIGHT = 118;

/** A path under public/ as the page can fetch it: './art/x.png' here, '/forward-edge/art/x.png' online. */
export function artUrl(path: string): string {
  return import.meta.env.BASE_URL + path.replace(/^\/+/, '');
}

const cache = new Map<string, HTMLImageElement>();

/**
 * The painted image for a slot once it has loaded, else null (the caller draws its code art).
 * Starts the download on first ask; a missing file just leaves the code art in place.
 */
export function artImage(path: string | null): HTMLImageElement | null {
  if (!path || typeof Image === 'undefined') return null;
  let img = cache.get(path);
  if (!img) {
    img = new Image();
    img.onerror = () => console.warn(`Art not found: ${artUrl(path)}; using the drawn version`);
    img.src = artUrl(path);
    cache.set(path, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

/** With ?template in the URL, painting guides are outlined over the art. */
export const SHOW_TEMPLATE = typeof location !== 'undefined' && new URLSearchParams(location.search).has('template');
