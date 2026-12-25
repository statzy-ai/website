// Moves the pieces from one picture to the next. Where they rest they are slices or pebbles; on the way they are drops,
// drawn out by their speed, that follow one current: up from where they are, around, and down onto their place from
// above. The last thing a piece does is settle, a little like jelly. A new picture can start while pieces are in the air.

import { PIECES, type Goal, type Layout } from './layouts';
import { clamp, mix, smooth, smoothstep } from './math';

/** Floats per piece in the buffer the renderers read: position, glow, turn, half size, dim, color, roundness. */
export const STRIDE = 16;

/** Seconds a piece takes to come to rest once it has landed. */
const SETTLE = 0.75;

export class Flight {
  readonly out = new Float32Array(PIECES * STRIDE);
  /** Added to each piece's light, by hovering and by the reading in the night scene. */
  readonly glow = new Float32Array(PIECES);
  /** How much each piece is in the air: 0 at rest, 1 on its way or waiting for its turn to leave. */
  readonly loose = new Float32Array(PIECES);
  /** Something changes place in this frame. */
  moving = false;
  /** Pieces are still on their way to this picture. */
  flying = false;

  private from = new Float32Array(PIECES * STRIDE);
  private start = new Float32Array(PIECES);
  private length = new Float32Array(PIECES).fill(1);
  private goal: Goal = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
  private last = 0;
  private to!: Layout;

  constructor(
    first: Layout,
    /** For people who asked for less motion: the pictures that move by themselves do not. */
    private still = false,
  ) {
    this.set(first);
  }

  get layout() {
    return this.to;
  }

  /** Puts every piece in place at once. */
  set(layout: Layout) {
    this.to = layout;
    this.start.fill(-1e6);
    this.moving = this.flying = true;
    this.step(this.last);
  }

  go(layout: Layout, now: number, spread: number, duration: number) {
    const airborne = this.flying;
    this.from.set(this.out);
    this.to = layout;
    this.moving = this.flying = true;
    for (let i = 0; i < PIECES; i++) {
      const s = i * STRIDE;
      const dx = layout.pos[i * 3] - this.out[s];
      const dy = layout.pos[i * 3 + 1] - this.out[s + 1];
      const dz = layout.pos[i * 3 + 2] - this.out[s + 2];
      const far = Math.min(1, Math.hypot(dx, dy, dz) / 60);
      this.start[i] = now + layout.delay[i] * spread * (airborne ? 0.4 : 1);
      this.length[i] = duration * (0.72 + 0.28 * far);
    }
  }

  step(now: number) {
    const { out, from, to, goal, still } = this;
    const dt = Math.max(1e-3, now - this.last);
    this.last = now;
    let flying = false;
    for (let i = 0; i < PIECES; i++) {
      const s = i * STRIDE;
      const p = i * 3;
      const q = i * 4;
      out[s + 3] = this.glow[i];
      if (!this.moving) continue;

      const t = (now - this.start[i]) / this.length[i];
      if (t <= 0) {
        flying = true;
        this.loose[i] = 1;
        continue;
      }

      goal.x = to.pos[p];
      goal.y = to.pos[p + 1];
      goal.z = to.pos[p + 2];
      goal.qx = to.quat[q];
      goal.qy = to.quat[q + 1];
      goal.qz = to.quat[q + 2];
      goal.qw = to.quat[q + 3];
      to.live?.(i, still ? 0 : now, this.glow[i], goal);

      if (t >= 1) {
        const since = now - this.start[i] - this.length[i];
        let sink = 0;
        let swell = 1;
        if (since < SETTLE) {
          flying = true;
          const fade = Math.exp(-5.5 * since) * (1 - since / SETTLE);
          sink = -Math.min(goal.y * 0.055, 1.1) * Math.sin(17 * since) * fade;
          swell = 1 + 0.16 * Math.cos(17 * since) * fade;
        }
        this.loose[i] = 0;
        out[s] = goal.x;
        out[s + 1] = goal.y + sink;
        out[s + 2] = goal.z;
        out[s + 4] = goal.qx;
        out[s + 5] = goal.qy;
        out[s + 6] = goal.qz;
        out[s + 7] = goal.qw;
        out[s + 8] = to.half[p] * swell;
        out[s + 9] = to.half[p + 1];
        out[s + 10] = to.half[p + 2] * swell;
        out[s + 11] = to.dim[i];
        out[s + 12] = to.color[p];
        out[s + 13] = to.color[p + 1];
        out[s + 14] = to.color[p + 2];
        out[s + 15] = to.round[i];
        continue;
      }
      flying = true;

      // Where it is on its way.
      const u = smooth(t);
      const v = 1 - u;
      this.loose[i] = 1 - smoothstep(0.75, 1, u);
      const x0 = from[s];
      const y0 = from[s + 1];
      const z0 = from[s + 2];
      const way = Math.hypot(goal.x - x0, goal.y - y0, goal.z - z0);
      // Pieces that go under the ground, or come from it, take the straight way.
      const free = goal.y < 0 || y0 < 0 ? 0 : 1;
      const lift = free * Math.min(12, way * 0.36);
      const a = v * v * v;
      const b = 3 * v * v * u;
      const c = 3 * v * u * u;
      const d = u * u * u;
      let x = a * x0 + b * mix(x0, goal.x, 0.12) + (c + d) * goal.x;
      let y = a * y0 + b * (y0 + lift) + c * (goal.y + lift) + d * goal.y;
      let z = a * z0 + b * mix(z0, goal.z, 0.12) + (c + d) * goal.z;
      // One current for all: neighbors are carried together, so they travel as streams and not as a cloud.
      const bump = Math.sin(Math.PI * u) * free;
      const turn = -0.62 * bump * bump * Math.min(1, way / 34);
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      const amount = bump * Math.min(4.6, way * 0.15);
      const px = x * cos + z * sin;
      const pz = z * cos - x * sin;
      x = px + amount * Math.sin(y * 0.21 + pz * 0.12 + now * 1.3);
      z = pz + amount * Math.sin(px * 0.13 - y * 0.17 + now * 1.1);
      y += amount * 0.7 * Math.sin(px * 0.16 + pz * 0.14 - now * 1.2);

      // How much of a drop it is, and which way the drop is drawn out.
      const drop = smoothstep(0, 0.2, u) * (1 - smoothstep(0.78, 1, u));
      let dx = x - out[s];
      let dy = y - out[s + 1];
      let dz = z - out[s + 2];
      const speed = Math.hypot(dx, dy, dz) || 1e-6;
      const sign = dy < 0 ? -1 / speed : 1 / speed;
      dx *= sign;
      dy *= sign;
      dz *= sign;
      const stretch = 1 + Math.min(1.9, (speed / dt) * 0.022);
      const h0 = mix(from[s + 8], to.half[p], u);
      const h1 = mix(from[s + 9], to.half[p + 1], u);
      const h2 = mix(from[s + 10], to.half[p + 2], u);
      const ball = clamp(Math.cbrt(h0 * h1 * h2) * 1.3, 0.05, 0.6);
      const thin = ball / Math.sqrt(stretch);

      out[s] = x;
      out[s + 1] = y;
      out[s + 2] = z;
      // Between the turns it rests in, the one that lays it along its way.
      const same = goal.qx * from[s + 4] + goal.qy * from[s + 5] + goal.qz * from[s + 6] + goal.qw * from[s + 7] < 0 ? -1 : 1;
      let qx = v * from[s + 4] + u * goal.qx * same;
      let qy = v * from[s + 5] + u * goal.qy * same;
      let qz = v * from[s + 6] + u * goal.qz * same;
      let qw = v * from[s + 7] + u * goal.qw * same;
      const n0 = 1 / (Math.hypot(qx, qy, qz, qw) || 1);
      const n1 = 1 / Math.hypot(1 + dy, dz, dx);
      const near = (qx * dz - qz * dx + qw * (1 + dy)) * n0 < 0 ? -1 : 1;
      qx = mix(qx * n0, dz * n1 * near, drop);
      qy = mix(qy * n0, 0, drop);
      qz = mix(qz * n0, -dx * n1 * near, drop);
      qw = mix(qw * n0, (1 + dy) * n1 * near, drop);
      const n = 1 / (Math.hypot(qx, qy, qz, qw) || 1);
      out[s + 4] = qx * n;
      out[s + 5] = qy * n;
      out[s + 6] = qz * n;
      out[s + 7] = qw * n;

      out[s + 8] = mix(h0, thin, drop);
      out[s + 9] = mix(h1, ball * stretch, drop);
      out[s + 10] = mix(h2, thin, drop);
      out[s + 11] = mix(from[s + 11], to.dim[i], u);
      // It takes its new color as it comes down: halfway between green and orange there is only mud.
      const dye = smoothstep(0.55, 0.9, u);
      for (let k = 12; k < 15; k++) out[s + k] = mix(from[s + k], to.color[p + k - 12], dye);
      out[s + 15] = mix(mix(from[s + 15], to.round[i], u), 2, drop);
    }
    this.flying = flying;
    this.moving = flying || (!still && !!to.live);
  }
}
