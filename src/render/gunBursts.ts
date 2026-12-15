/**
 * Our 30 mm rounds bursting where they strike: the chain gun fires high explosive, so each round
 * that hits the ground goes off with a flash and throws hot fragments out round it. A burst walked
 * across a position is a carpet of little explosions.
 *
 * By day it is small: a quick yellow-white wink and a few sparks over the dust it throws up (the
 * dust is the combat view's own). By night the flash is bright and the fragments fly out as
 * orange streaks, and it lights the ground for a moment. On the infrared camera it is white-hot:
 * a bigger flash, white fragments, and a warm cloud of hot dust and gas that hangs and fades.
 *
 * Not in the combat view's effects group, so the infrared camera sees it.
 */
import * as THREE from 'three';
import type { Look } from './world';

/** At most this many bursts drawn at once (the oldest go first). */
const MAX_BURSTS = 90;
/** Fragments thrown out by each burst, by look. */
const FRAGS = { day: 12, night: 18, flir: 16 } as const;
/**
 * A round striking a vehicle throws more off the steel: a fan of hot metal, faster, flatter and
 * brighter than what the earth throws, and lasting a little longer. Extra sparks per hit, by look.
 */
const METAL_FRAGS = { day: 14, night: 18, flir: 14 } as const;
const METAL_LIFE = 0.65;
/** Seconds the flash lasts, the fragments fly, and the hot cloud hangs on the infrared camera. */
const FLASH_LIFE = 0.24;
const FRAG_LIFE = 0.5;
const CLOUD_LIFE = 2.6;
const G = 9.8;
/** Flash radius, metres, by look: small by day, bigger by night, biggest white-hot in infrared. */
const FLASH_SIZE = { day: 2.4, night: 4.5, flir: 5.5 } as const;
/**
 * The least radius per metre of distance, so a burst a kilometre off still winks: by day barely,
 * by night and in infrared a clear point of light.
 */
const FLASH_MIN = { day: 0.013, night: 0.022, flir: 0.024 } as const;
const FRAG_MIN = { day: 0.004, night: 0.008, flir: 0.008 } as const;
/**
 * Out to FAR_FROM metres the least size grows with distance, so a burst there covers no less of
 * the screen than one at FAR_FROM. Beyond FAR_FROM it grows more slowly, as distance to the power
 * FAR_GROW, so a farther burst still looks smaller: at 1.5 km a third the size it shows at 200 m, at 3 km a fifth.
 */
const FAR_FROM = 200;
const FAR_GROW = 0.4;

/** The least size of something `least` per metre of distance across, seen from `dist` metres. */
export function farLeast(dist: number, least: number): number {
  return least * (dist <= FAR_FROM ? dist : FAR_FROM * (dist / FAR_FROM) ** FAR_GROW);
}
/** A fragment's least width, metres, and its streak: seconds of its flight the eye holds, by look. */
const FRAG_WIDTH = { day: 0.35, night: 0.5, flir: 0.5 } as const;
const FRAG_STREAK = { day: 0.06, night: 0.1, flir: 0.09 } as const;
const COLOURS = {
  day: { flash: new THREE.Color('#fff4c8'), frag: new THREE.Color('#ffd070') },
  night: { flash: new THREE.Color('#fff0b8'), frag: new THREE.Color('#ffb048') },
  flir: { flash: new THREE.Color('#f4fff4'), frag: new THREE.Color('#dcffdc') },
} as const;
/** The warm cloud left on the infrared picture: a pale green-white, faint. */
const CLOUD = new THREE.Color('#9ab89a');

interface Burst {
  x: number;
  y: number;
  z: number;
  at: number;
  seed: number;
  /** Struck a vehicle, not the ground. */
  metal: boolean;
}

export class GunBursts {
  private list: Burst[] = [];
  private meshes: THREE.Mesh[] = [];
  private geo = new THREE.IcosahedronGeometry(1, 0);
  /** Fragments: a short streak along the way each flies. */
  private fragGeo = new THREE.BoxGeometry(0.25, 0.25, 1);
  readonly group = new THREE.Group();

  /** A round bursting at (x, y, z) at combat time `now`; `metal` when it struck a vehicle. */
  add(x: number, y: number, z: number, now: number, metal = false) {
    if (this.list.length >= MAX_BURSTS) this.list.shift();
    this.list.push({ x, y, z, at: now, seed: Math.random(), metal });
  }

  clear() {
    this.list = [];
  }

  update(look: Look, now: number, eye: THREE.Vector3) {
    const last = look === 'flir' ? CLOUD_LIFE : Math.max(FRAG_LIFE, METAL_LIFE);
    this.list = this.list.filter((b) => now - b.at < last && now >= b.at - 0.05);
    const col = COLOURS[look];
    let n = 0;
    const next = (frag: boolean) => {
      let m = this.meshes[n];
      if (!m) {
        const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
        mat.userData.glow = true;
        m = new THREE.Mesh(this.geo, mat);
        this.meshes.push(m);
        this.group.add(m);
      }
      n++;
      m.geometry = frag ? this.fragGeo : this.geo;
      m.visible = true;
      m.rotation.set(0, 0, 0);
      return m;
    };
    const dir = new THREE.Vector3();
    for (const b of this.list) {
      const age = Math.max(0, now - b.at);
      const dist = Math.hypot(eye.x - b.x, eye.y - b.y, eye.z - b.z);
      // the hot cloud, on the infrared camera: it billows up and out and cools
      if (look === 'flir') {
        const t = age / CLOUD_LIFE;
        const m = next(false);
        const r = Math.max(3 + 7 * Math.sqrt(t), farLeast(dist, FLASH_MIN.flir) * (1 + t));
        m.scale.set(r, r * 0.7, r);
        m.position.set(b.x, b.y + 0.6 + r * 0.5 + t * 2, b.z);
        m.rotation.set(b.seed * 5, b.seed * 9, 0);
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.color.copy(CLOUD).multiplyScalar(0.42 * (1 - t) ** 1.5);
        mat.opacity = 1;
      }
      // the flash: up at once, gone in a tenth of a second
      if (age < FLASH_LIFE) {
        const t = age / FLASH_LIFE;
        const m = next(false);
        const r = Math.max(FLASH_SIZE[look] * (0.7 + 0.6 * t), farLeast(dist, FLASH_MIN[look]));
        m.scale.setScalar(r);
        m.position.set(b.x, b.y + r * 0.45, b.z);
        m.rotation.set(b.seed * 7, b.seed * 3, t);
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.color.copy(col.flash).multiplyScalar(1 - t * t);
        mat.opacity = 1;
      }
      // fragments: flung out low and up, falling, burning out
      if (age < FRAG_LIFE) {
        const t = age / FRAG_LIFE;
        const k = FRAGS[look];
        const w = Math.max(FRAG_WIDTH[look], farLeast(dist, FRAG_MIN[look]));
        for (let i = 0; i < k; i++) {
          const a = b.seed * 6.28 + (i / k) * Math.PI * 2 + Math.sin(i * 12.9 + b.seed * 40) * 0.4;
          const speed = 24 + 18 * ((Math.sin(i * 7.3 + b.seed * 91) + 1) / 2);
          const lift = 0.35 + 0.5 * ((Math.sin(i * 3.1 + b.seed * 17) + 1) / 2);
          const vh = speed * Math.sqrt(1 - lift * lift), vy = speed * lift;
          const vx = Math.cos(a) * vh, vz = Math.sin(a) * vh;
          const y = b.y + 0.3 + vy * age - 0.5 * G * age * age;
          if (y < b.y - 0.5) continue;
          // some bigger, some smaller, so the shower is not all one size
          const size = 0.65 + 0.7 * ((Math.sin(i * 5.7 + b.seed * 63) + 1) / 2);
          const m = next(true);
          m.position.set(b.x + vx * age, y, b.z + vz * age);
          // a streak along its flight, as the eye sees a fast spark
          dir.set(vx, vy - G * age, vz);
          m.lookAt(m.position.x + dir.x, m.position.y + dir.y, m.position.z + dir.z);
          m.scale.set(w * size, w * size, Math.max(w * size * 2, dir.length() * FRAG_STREAK[look]));
          const mat = m.material as THREE.MeshBasicMaterial;
          mat.color.copy(col.frag).multiplyScalar((1 - t) ** 1.3 * (look === 'day' ? 0.7 : 1) * (0.75 + 0.25 * size));
          mat.opacity = 1;
        }
      }
      // off a vehicle: a fan of bright sparks off the steel, fast and flat, bouncing off the ground
      if (b.metal && age < METAL_LIFE) {
        const t = age / METAL_LIFE;
        const k = METAL_FRAGS[look];
        const w = Math.max(FRAG_WIDTH[look] * 0.8, farLeast(dist, FRAG_MIN[look]));
        for (let i = 0; i < k; i++) {
          const r1 = (Math.sin(i * 9.1 + b.seed * 77) + 1) / 2;
          const r2 = (Math.sin(i * 4.7 + b.seed * 29) + 1) / 2;
          const r3 = (Math.sin(i * 2.3 + b.seed * 53) + 1) / 2;
          const a = b.seed * 11 + (i / k) * Math.PI * 2 + (r1 - 0.5) * 0.8;
          const speed = 35 + 40 * r2;
          const lift = 0.1 + 0.55 * r3;
          const vh = speed * Math.sqrt(1 - lift * lift);
          let vy = speed * lift;
          const vx = Math.cos(a) * vh, vz = Math.sin(a) * vh;
          // each spark lives its own span, so they wink out one by one
          const own = METAL_LIFE * (0.45 + 0.55 * r1);
          if (age > own) continue;
          let y = b.y + vy * age - 0.5 * G * age * age;
          // once down, it skips off the ground once, low
          const floor = b.y - 1;
          if (y < floor) {
            const tDown = (vy + Math.sqrt(vy * vy + 2 * G * (b.y - floor))) / G;
            const after = age - tDown;
            vy = (vy - G * tDown) * -0.35;
            y = floor + vy * after - 0.5 * G * after * after;
            if (y < floor) continue;
            vy -= G * after;
          } else vy -= G * age;
          const m = next(true);
          m.position.set(b.x + vx * age, y, b.z + vz * age);
          dir.set(vx, vy, vz);
          m.lookAt(m.position.x + dir.x, m.position.y + dir.y, m.position.z + dir.z);
          const ws = w * (0.6 + 0.6 * r2);
          m.scale.set(ws, ws, Math.max(ws * 2, dir.length() * FRAG_STREAK[look] * 1.2));
          const mat = m.material as THREE.MeshBasicMaterial;
          mat.color.copy(col.flash).lerp(col.frag, t).multiplyScalar((1 - age / own) ** 1.1 * (look === 'day' ? 0.85 : 1.1));
          mat.opacity = 1;
        }
      }
    }
    for (let i = n; i < this.meshes.length; i++) this.meshes[i].visible = false;
  }
}
