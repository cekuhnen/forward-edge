// Mouse flying (an option): with the mouse captured, moving it moves a virtual cyclic. Push the
// mouse away from you for stick forward (nose down), pull it back for stick back, as a real
// stick; the invert option turns that round. Left and right move the stick sideways. When the
// mouse rests the stick drifts slowly back to the middle, so a turn has to be held.
// The wheel moves the collective, the left button locks and fires, the right one picks the
// next target (input.ts).

/** Screen pixels of mouse travel for the stick to go all the way over. */
export const MOUSE_TRAVEL = 160;
/** Stick travel a second back toward the middle while the mouse rests. */
export const MOUSE_RETURN = 0.6;
/** The mouse counts as resting after this long without moving, seconds. */
export const MOUSE_REST = 0.25;

export interface MouseStick {
  x: number;
  y: number;
  /** Seconds since the mouse last moved. */
  still: number;
}

export function newMouseStick(): MouseStick {
  return { x: 0, y: 0, still: 0 };
}

const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

/** Move the stick by the mouse's movement (pixels) over dt seconds. */
export function stepMouseStick(s: MouseStick, dx: number, dy: number, dt: number, invert: boolean): MouseStick {
  if (dx === 0 && dy === 0) {
    const still = s.still + dt;
    if (still < MOUSE_REST) return { ...s, still };
    const back = (v: number) => Math.sign(v) * Math.max(0, Math.abs(v) - MOUSE_RETURN * dt);
    return { x: back(s.x), y: back(s.y), still };
  }
  // screen y grows downward: moving the mouse away from you (up the screen) pushes the stick forward
  return { x: clamp1(s.x + dx / MOUSE_TRAVEL), y: clamp1(s.y + ((invert ? dy : -dy) / MOUSE_TRAVEL)), still: 0 };
}
