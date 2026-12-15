// The OH-58D Kiowa Warrior's front view (co-op). The instruments sit in the same slots as the
// Apache's (cockpitLayout.ts), so the live layer draws over either; what differs is the cabin
// round them. The Kiowa's pilot sits in the right seat of a side-by-side cockpit, so the
// windscreen's centre post stands off to the left with the standby compass on it, the pilot's
// own door frame is close on the right, and the far door's frame is beyond the post. Above is the
// cabin roof with its tinted overhead window. The panel is the Army's dark grey under a flat
// black glare shield.

import { ART, coamingPath, fillPath, linear, paintInstruments, screw, strut } from './cockpitArt';
import { COAMING, KIOWA_PICKS } from './cockpitLayout';
import { Gfx, W, H } from './gfx';

const KIOWA = {
  shieldTop: '#1a1c1e',
  shieldBottom: '#0c0d0e',
  shieldEdge: '#3c4146',
  panelTop: '#34383c',
  panelBottom: '#222528',
  tint: 'rgba(40, 120, 70, 0.28)',
};

/** Centre windscreen post: from under the glare shield up to the roof. */
const POST: [number, number, number, number] = [44, 126, 34, 0];

function paintCabin(g: Gfx) {
  const c = g.ctx;
  // the overhead window: green-tinted glass in the roof
  c.fillStyle = linear(g, 0, 0, 0, 16, [[0, 'rgba(40,120,70,0.45)'], [1, 'rgba(40,120,70,0)']]);
  c.fillRect(0, 0, W, 16);
  // a faint glare across the windscreen
  c.fillStyle = 'rgba(255,255,255,0.035)';
  c.beginPath();
  c.moveTo(190, 14);
  c.lineTo(232, 14);
  c.lineTo(178, COAMING.y);
  c.lineTo(136, COAMING.y);
  c.fill();
  // roof edge over the windscreen
  strut(g, -10, 3, W + 10, 3, 7);
  g.line(0, 7, W, 7, '#5a646e', 0.5);
  // the far door's frame, beyond the left seat
  strut(g, 2, 152, 12, 3, 5);
  // centre post, the standby compass on it
  strut(g, ...POST, 5);
  standbyCompass(g, 39.5, 30);
  // the pilot's own door frame, close on the right
  strut(g, 304, 154, 296, 3, 9);
}

/** The whiskey compass hanging on the centre post. */
function standbyCompass(g: Gfx, x: number, y: number) {
  // a black case on a bracket, its card behind a round window with the red lubber line
  g.rect(x - 1, y - 5, 2, 5, ART.pillarMid);
  g.rect(x - 7, y - 0.5, 14, 11, ART.shadow);
  g.ctx.fillStyle = linear(g, 0, y, 0, y + 10, [[0, '#30353a'], [1, '#121416']]);
  g.ctx.fillRect(x - 6.5, y, 13, 10);
  fillPath(g, () => g.ctx.ellipse(x, y + 5, 4.5, 3.6, 0, 0, Math.PI * 2), '#d8d2bc');
  for (const dx of [-3, -1.5, 1.5, 3]) g.line(x + dx, y + 2.6, x + dx, y + 3.6, '#303030', 0.4);
  g.line(x, y + 1.6, x, y + 8.4, '#d02020', 0.7);
  g.line(x - 6.5, y + 9.8, x + 6.5, y + 9.8, ART.light, 0.4);
}

function paintPanel(g: Gfx) {
  const c = g.ctx;
  // flat black glare shield
  fillPath(g, () => coamingPath(g), linear(g, 0, COAMING.y, 0, COAMING.y + COAMING.lip, [[0, KIOWA.shieldTop], [1, KIOWA.shieldBottom]]));
  // dark grey panel below its lip
  fillPath(g, () => coamingPath(g, COAMING.lip), linear(g, 0, COAMING.y + COAMING.lip, 0, H, [[0, KIOWA.panelTop], [1, KIOWA.panelBottom]]));
  // the shield's shadow on the panel
  c.save();
  c.beginPath();
  coamingPath(g, COAMING.lip);
  c.clip();
  for (let i = 0; i < 5; i++) {
    c.beginPath();
    coamingPath(g, COAMING.lip + i);
    c.strokeStyle = `rgba(0,0,0,${0.6 - i * 0.11})`;
    c.lineWidth = 1;
    c.stroke();
  }
  c.restore();
  // its soft front edge
  const { y, sideY, inner } = COAMING;
  c.beginPath();
  c.moveTo(0, sideY);
  c.quadraticCurveTo(inner * 0.45, y + 2, inner, y);
  c.lineTo(W - inner, y);
  c.quadraticCurveTo(W - inner * 0.45, y + 2, W, sideY);
  c.strokeStyle = KIOWA.shieldEdge;
  c.lineWidth = 0.6;
  c.stroke();
  // panel edges: quarter-turn fasteners rather than the Apache's rivets
  for (const x of [41, 279]) {
    g.line(x, 140, x, H, ART.shadow, 0.8);
    g.line(x + 0.8, 140, x + 0.8, H, '#4a5056', 0.4);
  }
  for (const [x, yy] of [[20, 146], [20, 196], [300, 146], [300, 196]]) screw(g, x, yy);
  g.text('OH-58D', W - 21, 143, '#6c747c', 'small', 'center');
  // the target pick buttons along the shield's front, either side of the damage lamps
  for (const { label, box: { x, y, w, h } } of KIOWA_PICKS) {
    g.rect(x - 0.5, y - 0.5, w + 1, h + 1, '#000000');
    g.bevel(x, y, w, h, '#24282c', '#4e565e', '#101214');
    g.text(label, x + w / 2, y + 0.5, '#8c949c', 'small', 'center');
  }
}

/** The Kiowa's whole static front view, in logical coordinates. */
export function paintKiowaArt(g: Gfx) {
  paintCabin(g);
  paintPanel(g);
  paintInstruments(g);
}
