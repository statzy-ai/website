// Moves the blocks from one picture to the next. Each block flies its own arc: up from where it
// is, and down onto its place from above. A new picture can start while blocks are in the air.

import { BLOCKS, type Layout } from './layouts';
import { clamp, smooth } from './math';

/** Floats per block in the buffer the renderers read: position, glow, turn, half size, dim, color. */
export const STRIDE = 16;

export class Flight {
  readonly out = new Float32Array(BLOCKS * STRIDE);
  /** Added to each block's light, by hovering and by the reading in the night scene. */
  readonly glow = new Float32Array(BLOCKS);
  moving = false;

  private from = new Float32Array(BLOCKS * STRIDE);
  private start = new Float32Array(BLOCKS);
  private length = new Float32Array(BLOCKS).fill(1);
  private spin = new Float32Array(BLOCKS * 3);
  private to!: Layout;

  constructor(first: Layout) {
    for (let i = 0; i < BLOCKS; i++) {
      const a = i * 2.399963;
      const z = ((i * 0.618034) % 1) * 2 - 1;
      const r = Math.sqrt(1 - z * z);
      this.spin.set([Math.cos(a) * r, z, Math.sin(a) * r], i * 3);
    }
    this.set(first);
  }

  get layout() {
    return this.to;
  }

  /** Puts every block in place at once. */
  set(layout: Layout) {
    this.to = layout;
    this.start.fill(-1e6);
    this.moving = true;
    this.step(0);
  }

  go(layout: Layout, now: number, spread: number, duration: number) {
    const airborne = this.moving;
    this.from.set(this.out);
    this.to = layout;
    this.moving = true;
    for (let i = 0; i < BLOCKS; i++) {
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
    const { out, from, to, spin } = this;
    let moving = false;
    for (let i = 0; i < BLOCKS; i++) {
      const s = i * STRIDE;
      const p = i * 3;
      const q = i * 4;
      out[s + 3] = this.glow[i];
      if (!this.moving) continue;

      const t = clamp((now - this.start[i]) / this.length[i]);
      if (t >= 1) {
        out[s] = to.pos[p];
        out[s + 1] = to.pos[p + 1];
        out[s + 2] = to.pos[p + 2];
        out[s + 4] = to.quat[q];
        out[s + 5] = to.quat[q + 1];
        out[s + 6] = to.quat[q + 2];
        out[s + 7] = to.quat[q + 3];
        out[s + 8] = to.half[p];
        out[s + 9] = to.half[p + 1];
        out[s + 10] = to.half[p + 2];
        out[s + 11] = to.dim[i];
        out[s + 12] = to.color[p];
        out[s + 13] = to.color[p + 1];
        out[s + 14] = to.color[p + 2];
        continue;
      }
      moving = true;
      if (t <= 0) continue;

      const u = smooth(t);
      const v = 1 - u;
      const x0 = from[s];
      const y0 = from[s + 1];
      const z0 = from[s + 2];
      const x1 = to.pos[p];
      const y1 = to.pos[p + 1];
      const z1 = to.pos[p + 2];
      const way = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
      // Blocks that go under the ground, or come from it, take the straight way.
      const lift = y1 < 0 || y0 < 0 ? 0 : Math.min(16, way * 0.42);
      const a = v * v * v;
      const b = 3 * v * v * u;
      const c = 3 * v * u * u;
      const d = u * u * u;
      const drift = way * 0.1 * v * u;
      out[s] = a * x0 + b * (x0 + (x1 - x0) * 0.12) + c * x1 + d * x1 + spin[p] * drift;
      out[s + 1] = a * y0 + b * (y0 + lift) + c * (y1 + lift) + d * y1;
      out[s + 2] = a * z0 + b * (z0 + (z1 - z0) * 0.12) + c * z1 + d * z1 + spin[p + 2] * drift;

      // From one turn to the other, with a tumble in between that ends where it began.
      const turn = to.quat[q] * from[s + 4] + to.quat[q + 1] * from[s + 5] + to.quat[q + 2] * from[s + 6] + to.quat[q + 3] * from[s + 7];
      const sign = turn < 0 ? -1 : 1;
      let qx = v * from[s + 4] + u * to.quat[q] * sign;
      let qy = v * from[s + 5] + u * to.quat[q + 1] * sign;
      let qz = v * from[s + 6] + u * to.quat[q + 2] * sign;
      let qw = v * from[s + 7] + u * to.quat[q + 3] * sign;
      const angle = Math.min(1, way / 24) * 1.5 * Math.sin(Math.PI * u) ** 2;
      if (angle > 0.001) {
        const h = Math.sin(angle / 2);
        const w = Math.cos(angle / 2);
        const ax = spin[p] * h;
        const ay = spin[p + 1] * h;
        const az = spin[p + 2] * h;
        const nx = w * qx + ax * qw + ay * qz - az * qy;
        const ny = w * qy - ax * qz + ay * qw + az * qx;
        const nz = w * qz + ax * qy - ay * qx + az * qw;
        const nw = w * qw - ax * qx - ay * qy - az * qz;
        qx = nx;
        qy = ny;
        qz = nz;
        qw = nw;
      }
      const n = 1 / (Math.hypot(qx, qy, qz, qw) || 1);
      out[s + 4] = qx * n;
      out[s + 5] = qy * n;
      out[s + 6] = qz * n;
      out[s + 7] = qw * n;

      for (let k = 0; k < 3; k++) {
        out[s + 8 + k] = v * from[s + 8 + k] + u * to.half[p + k];
        out[s + 12 + k] = v * from[s + 12 + k] + u * to.color[p + k];
      }
      out[s + 11] = v * from[s + 11] + u * to.dim[i];
    }
    this.moving = moving;
  }
}
