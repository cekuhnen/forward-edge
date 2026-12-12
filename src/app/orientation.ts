// A touch screen held upright (an iPad in portrait): the game is drawn small with black above
// and below, so it waits behind a card asking for the device to be turned sideways. A desktop
// window that happens to be tall is left alone.

import type { Gfx } from '../ui/gfx';
import { H, W } from '../ui/gfx';
import { METAL, plate } from '../ui/theme';

/** The game should wait for the device to be turned: a touch-only screen, taller than wide. */
export function needsTurn(width: number, height: number, touchOnly: boolean): boolean {
  return touchOnly && height > width;
}

/** The device has a finger, not a mouse, as its main pointer. */
export function touchOnly(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
}

/** The card over the paused game: a tablet turning onto its side. */
export function drawTurnCard(g: Gfx, clock: number) {
  const w = 200, h = 96, x = (W - w) / 2, y = (H - h) / 2;
  plate(g, x, y, w, h);
  g.text('TURN IT SIDEWAYS', W / 2, y + 10, METAL.title, 'bold', 'center');
  // the tablet: upright, then on its side, back and forth
  const side = Math.floor(clock / 1.2) % 2 === 1;
  const cx = W / 2, cy = y + 50;
  const [tw, th] = side ? [44, 30] : [24, 36];
  g.rect(cx - tw / 2 - 2, cy - th / 2 - 2, tw + 4, th + 4, '#101018');
  g.rect(cx - tw / 2, cy - th / 2, tw, th, side ? '#2030c0' : '#38384a');
  if (side) {
    // the game on its screen: sky over a green strip
    g.rect(cx - tw / 2, cy + th / 2 - 8, tw, 8, '#2a7a30');
    g.text('FORWARD', cx, cy - 10, METAL.title, 'small', 'center');
    g.text('EDGE', cx, cy - 3, METAL.title, 'small', 'center');
  }
  g.text('FORWARD EDGE FLIES IN LANDSCAPE. THE GAME WAITS', W / 2, y + h - 14, '#ffffff', 'small', 'center');
}
