// Building blocks for the 3D models: small shapes in metres, placed and turned, then merged into
// one mesh per colour, so a detailed model still costs only a handful of draws.
//
// Everything is flat shaded and drawn from both sides, so faces may wind either way and a single
// plate (a fin, a shield, a tarp) needs no thickness.

import * as THREE from 'three';

export type G = THREE.BufferGeometry;
export type P2 = [number, number];
export type P3 = [number, number, number];

const euler = new THREE.Euler();
const mat = new THREE.Matrix4();

/** Plain triangles with positions only: what every shape is turned into before merging. */
function clean(g: G): G {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== 'position') n.deleteAttribute(k);
  return n;
}

/** Turn a shape (roll about z, then pitch about x, then heading about y), then move it. */
export function place(g: G, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): G {
  if (rx || ry || rz) g.applyMatrix4(mat.makeRotationFromEuler(euler.set(rx, ry, rz, 'YXZ')));
  if (x || y || z) g.translate(x, y, z);
  return g;
}

/** A box centred on (x, y, z). */
export function box(w: number, h: number, l: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): G {
  return place(clean(new THREE.BoxGeometry(w, h, l)), x, y, z, rx, ry, rz);
}

/** A box standing on y (its bottom there), centred on x and z. */
export function block(w: number, h: number, l: number, x = 0, y = 0, z = 0): G {
  return box(w, h, l, x, y + h / 2, z);
}

/**
 * A cylinder or cone centred on (x, y, z), along an axis: 'y' up (r1 at the top), 'z' with r1
 * towards +z, 'x' with r1 towards +x.
 */
export function cyl(r1: number, r2: number, len: number, seg: number, axis: 'x' | 'y' | 'z', x = 0, y = 0, z = 0, open = false): G {
  const g = clean(new THREE.CylinderGeometry(r1, r2, len, seg, 1, open));
  if (axis === 'z') g.rotateX(Math.PI / 2);
  else if (axis === 'x') g.rotateZ(-Math.PI / 2);
  return place(g, x, y, z);
}

/** A tube from point a to point b. */
export function rod(a: P3, b: P3, r: number, seg = 5, r2 = r): G {
  const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = dir.length();
  const g = clean(new THREE.CylinderGeometry(r2, r, len, seg, 1, false));
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  return g;
}

/** A sphere or, scaled, an ellipsoid, centred on (x, y, z). */
export function ball(r: number, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, ws = 8, hs = 6): G {
  const g = clean(new THREE.SphereGeometry(r, ws, hs));
  g.scale(sx, sy, sz);
  return place(g, x, y, z);
}

/** A dome: the top part of a sphere down to `cut` (0 = half sphere), standing on y. */
export function dome(r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, cut = 0, ws = 10, hs = 4): G {
  const theta = Math.acos(Math.max(-1, Math.min(1, cut)));
  const g = clean(new THREE.SphereGeometry(r, ws, hs, 0, Math.PI * 2, 0, theta));
  g.translate(0, -r * cut, 0);
  g.scale(sx, sy, sz);
  return place(g, x, y, z);
}

/** A shape turned about the vertical: points are [radius, height]. */
export function lathe(pts: P2[], seg: number, x = 0, y = 0, z = 0, phase = 0): G {
  const g = clean(new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h)), seg, phase));
  return place(g, x, y, z);
}

function triangulate(pts: P2[]): number[][] {
  return THREE.ShapeUtils.triangulateShape(pts.map(([a, b]) => new THREE.Vector2(a, b)), []);
}

/**
 * Cross-sections joined into a body: each station is [z, points across in x and y], every
 * station with the same number of points. Closed bodies get their ends capped.
 */
export function loft(stations: [number, P2[]][], closed = true, caps = true): G {
  const pos: number[] = [];
  const n = stations[0][1].length;
  const edges = closed ? n : n - 1;
  for (let s = 0; s < stations.length - 1; s++) {
    const [za, a] = stations[s];
    const [zb, b] = stations[s + 1];
    for (let i = 0; i < edges; i++) {
      const j = (i + 1) % n;
      pos.push(a[i][0], a[i][1], za, b[i][0], b[i][1], zb, b[j][0], b[j][1], zb);
      pos.push(a[i][0], a[i][1], za, b[j][0], b[j][1], zb, a[j][0], a[j][1], za);
    }
  }
  if (closed && caps) {
    for (const s of [stations[0], stations[stations.length - 1]]) {
      const [z, p] = s;
      // a cap shrunk to a line or a point has no area to fill
      if (area(p) < 1e-6) continue;
      for (const t of triangulate(p)) for (const k of t) pos.push(p[k][0], p[k][1], z);
    }
  }
  return geometry(pos);
}

function area(p: P2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a / 2);
}

/**
 * A flat profile given thickness: 'side' profiles are [z, y] and thickened across x, 'front'
 * profiles [x, y] thickened along z, 'top' profiles [x, z] thickened up y. Centred on the
 * profile's plane, then moved by (x, y, z).
 */
export function slab(pts: P2[], t: number, view: 'side' | 'front' | 'top', x = 0, y = 0, z = 0): G {
  const g = loft([[-t / 2, pts], [t / 2, pts]]);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i), v = p.getY(i), w = p.getZ(i);
    if (view === 'side') p.setXYZ(i, w + x, v + y, u + z);
    else if (view === 'top') p.setXYZ(i, u + x, w + y, v + z);
    else p.setXYZ(i, u + x, v + y, w + z);
  }
  return g;
}

/** A flat polygon through 3D points (a window, a hatch, a plate). */
export function poly(pts: P3[]): G {
  const pos: number[] = [];
  for (let i = 1; i < pts.length - 1; i++) pos.push(...pts[0], ...pts[i], ...pts[i + 1]);
  return geometry(pos);
}

/**
 * A band between two closed outlines in the z-y plane (outer and inner, the same length), from
 * x0 to x1: a track run round its wheels, a tyre seen from the side.
 */
export function band(outer: P2[], inner: P2[], x0: number, x1: number): G {
  const pos: number[] = [];
  const n = outer.length;
  const q = (a: P3, b: P3, c: P3, d: P3) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [oz, oy] = outer[i], [pz, py] = outer[j], [iz, iy] = inner[i], [jz, jy] = inner[j];
    q([x0, oy, oz], [x1, oy, oz], [x1, py, pz], [x0, py, pz]);
    q([x0, iy, iz], [x1, iy, iz], [x1, jy, jz], [x0, jy, jz]);
    for (const x of [x0, x1]) q([x, oy, oz], [x, py, pz], [x, jy, jz], [x, iy, iz]);
  }
  return geometry(pos);
}

/** The outline round a set of circles [z, y, r], as seen from the side: a convex hull. */
export function hullOf(circles: [number, number, number][], per = 10): P2[] {
  const pts: P2[] = [];
  for (const [z, y, r] of circles) {
    for (let k = 0; k < per; k++) {
      const a = (k / per) * Math.PI * 2;
      pts.push([z + Math.cos(a) * r, y + Math.sin(a) * r]);
    }
  }
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: P2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: P2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** A convex outline moved inwards by d, point for point. */
export function inset(p: P2[], d: number): P2[] {
  let cz = 0, cy = 0;
  for (const [z, y] of p) {
    cz += z / p.length;
    cy += y / p.length;
  }
  return p.map(([z, y], i) => {
    const [az, ay] = p[(i + p.length - 1) % p.length], [bz, by] = p[(i + 1) % p.length];
    // normals of the two edges at this point, pointing in
    const n1 = norm(-(y - ay), z - az), n2 = norm(-(by - y), bz - z);
    let nz = n1[0] + n2[0], ny = n1[1] + n2[1];
    const l = Math.hypot(nz, ny) || 1;
    nz /= l;
    ny /= l;
    // pick the side towards the middle
    if (nz * (cz - z) + ny * (cy - y) < 0) {
      nz = -nz;
      ny = -ny;
    }
    const k = d / Math.max(0.3, Math.abs(nz * n1[0] + ny * n1[1]));
    return [z + nz * k, y + ny * k];
  });
}

function norm(a: number, b: number): P2 {
  const l = Math.hypot(a, b) || 1;
  return [a / l, b / l];
}

/** A cross-section for loft(): a rounded box w wide and h high round centre height yc. */
export function section(w: number, h: number, yc: number, n = 12, square = 2.6, flat = 0): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    // start at the bottom, go round
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    const x = Math.sign(c) * Math.abs(c) ** (2 / square) * (w / 2);
    let y = Math.sign(s) * Math.abs(s) ** (2 / square) * (h / 2);
    // a flatter belly
    if (s < 0) y *= 1 - flat;
    out.push([x, yc + y]);
  }
  return out;
}

/** The same shape mirrored left to right. */
export function mirror(g: G): G {
  const m = g.clone();
  m.scale(-1, 1, 1);
  return m;
}

function geometry(pos: number[]): G {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** Join plain triangle geometries into one. */
export function merge(list: G[]): G {
  let n = 0;
  for (const g of list) n += g.getAttribute('position').count * 3;
  const out = new Float32Array(n);
  let o = 0;
  for (const g of list) {
    const a = g.getAttribute('position').array as Float32Array;
    out.set(a, o);
    o += a.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(out, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * A model's parts by colour, merged into one mesh each. `sym` adds a part and its mirror image
 * across the model's centre line.
 */
export class Parts {
  private by = new Map<string, G[]>();

  add(color: string, ...gs: G[]): this {
    let list = this.by.get(color);
    if (!list) this.by.set(color, (list = []));
    list.push(...gs);
    return this;
  }

  sym(color: string, ...gs: G[]): this {
    return this.add(color, ...gs, ...gs.map(mirror));
  }

  /** Add the merged meshes to `into` (a new group if none) and return it. */
  build(material: (color: string) => THREE.Material, into: THREE.Object3D = new THREE.Group()): THREE.Object3D {
    for (const [color, list] of this.by) {
      if (!list.length) continue;
      into.add(new THREE.Mesh(merge(list), material(color)));
    }
    this.by.clear();
    return into;
  }

  /** Triangles so far, for checking the budget. */
  get triangles(): number {
    let n = 0;
    for (const list of this.by.values()) for (const g of list) n += g.getAttribute('position').count / 3;
    return n;
  }

  /** All parts in one list with their colours (for baking into a bigger mesh). */
  entries(): [string, G][] {
    const out: [string, G][] = [];
    for (const [c, list] of this.by) for (const g of list) out.push([c, g]);
    return out;
  }
}

const cache = new Map<string, THREE.Material>();

/**
 * Flat-shaded colour for models. Vehicles are `hot` (white on the infrared camera); buildings
 * and wrecks are not.
 */
export function paint(color: string, hot = true): THREE.Material {
  const key = `${color}/${hot}`;
  let m = cache.get(key);
  if (!m) {
    m = new THREE.MeshLambertMaterial({ color, flatShading: true, side: THREE.DoubleSide });
    m.userData.hot = hot;
    cache.set(key, m);
  }
  return m;
}
