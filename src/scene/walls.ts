// Keeps the pieces in the air off the words. Each block of text beside the picture is a wall for the current: the pieces
// that would pass behind it slide along its edge. Pieces at rest are never moved.

import { ORDER_COUNT } from './orders';
import { STRIDE } from './motion';
import { mix, smoothstep, type Mat4, type Vec3 } from './math';

/** The edge of a block of text that faces the picture, in CSS pixels. */
export interface Wall {
  /** Which words it is of, and on which side. */
  id: string;
  /** Which side of the text it is. */
  edge: 'left' | 'right' | 'top' | 'bottom';
  at: number;
  /** Where it starts and ends: across for a top or bottom edge, down for the other two. */
  from: number;
  to: number;
  /** The pieces may go around its ends, instead of having it from one side of the window to the other. */
  ends: boolean;
}

export interface Camera {
  view: Mat4;
  right: Vec3;
  top: Vec3;
  /** Half the height of what is seen, one unit away. */
  tan: number;
  width: number;
  height: number;
}

/** Pixels left free between the words and the pieces. */
const GAP = 14;
/** Pixels from there at which a piece begins to feel the wall. */
const SOFT = 90;
/** Pixels past the end of a wall in which it stops being felt. */
const FADE = 130;

export class Walls {
  private drawn = new Float32Array(0);
  private known = new Map<string, { wall: Wall; strength: number }>();
  /** How much the walls are felt: nothing with the pieces at rest, and little by little when they set off. */
  private felt = 0;
  private fresh = false;

  /** The picture changed with nobody looking: what comes next starts with the walls in place. */
  reset() {
    this.known.clear();
    this.fresh = true;
  }

  /** The pieces as they are drawn: `pieces` itself when no wall is near. `loose` is how much each one is in the air. */
  bend(pieces: Float32Array<ArrayBuffer>, loose: Float32Array, walls: Wall[], flying: boolean, camera: Camera, dt: number): Float32Array<ArrayBuffer> {
    const by = 1 - Math.exp(-dt / 0.09);
    const goal = flying ? 1 : 0;
    this.felt = this.fresh ? goal : mix(this.felt, goal, by);
    this.fresh = false;

    const key = (wall: Wall, ends = wall.ends) => `${wall.id} ${ends}`;
    const there = new Set(walls.map((wall) => key(wall)));
    for (const wall of walls) {
      const k = this.known.get(key(wall));
      // Words come in from the edge of the window with their wall. Only a wall that changes its ends does it little by little.
      if (k) k.wall = wall;
      else this.known.set(key(wall), { wall, strength: this.known.has(key(wall, !wall.ends)) ? 0 : 1 });
    }
    for (const [id, k] of this.known) {
      k.strength = mix(k.strength, there.has(id) ? 1 : 0, by);
      // Words that are no longer of this picture let go at once: the pieces may be on their other side now.
      if (!there.has(id) && (k.strength < 0.01 || !there.has(key(k.wall, !k.wall.ends)))) this.known.delete(id);
    }
    if (!this.known.size || this.felt < 0.01) return pieces;
    // The ones at the sides go first: a piece they move may come to be over or under other words.
    const upright = (wall: Wall) => (wall.edge === 'left' || wall.edge === 'right' ? 0 : 1);
    const felt = [...this.known.values()].sort((a, b) => upright(a.wall) - upright(b.wall));

    if (this.drawn.length !== pieces.length) this.drawn = new Float32Array(pieces.length);
    const { drawn } = this;
    drawn.set(pieces);
    const { view: v, right, top, tan, width, height } = camera;
    for (let i = 0; i < ORDER_COUNT; i++) {
      const s = i * STRIDE;
      const x = pieces[s];
      const y = pieces[s + 1];
      const z = pieces[s + 2];
      if (loose[i] <= 0 || y < 0) continue;
      const w = v[3] * x + v[7] * y + v[11] * z + v[15];
      const px = (((v[0] * x + v[4] * y + v[8] * z + v[12]) / w + 1) / 2) * width;
      const py = ((1 - (v[1] * x + v[5] * y + v[9] * z + v[13]) / w) / 2) * height;
      // From units to pixels at the distance of the piece, and how far its drop reaches from its middle, across and up.
      const pixels = height / (2 * w * tan);
      const [qx, qy, qz, qw] = [pieces[s + 4], pieces[s + 5], pieces[s + 6], pieces[s + 7]];
      const [lx, ly, lz] = [2 * (qx * qy - qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qw * qx)];
      const long = pieces[s + 9];
      const reach = (d: Vec3) => (Math.abs(lx * d[0] + ly * d[1] + lz * d[2]) * long + pieces[s + 8] * 0.6) * pixels;
      let dx = 0;
      let dy = 0;
      for (const { wall, strength } of felt) {
        const beside = wall.edge === 'left' || wall.edge === 'right';
        const sign = wall.edge === 'right' || wall.edge === 'bottom' ? 1 : -1;
        const away = ((beside ? px : py) - wall.at) * sign - GAP - reach(beside ? right : top);
        if (away >= SOFT) continue;
        const on = beside ? py : px + dx;
        const along = smoothstep(wall.from - FADE, wall.from, on) * (1 - smoothstep(wall.to, wall.to + FADE, on));
        // The farther behind the words it would be, the nearer to their edge, but never past it.
        const push = (SOFT * Math.exp((away - SOFT) / SOFT) - away) * sign * along * strength * this.felt * loose[i];
        if (beside) dx += push;
        else dy += push;
      }
      if (!dx && !dy) continue;
      for (let a = 0; a < 3; a++) drawn[s + a] += (right[a] * dx - top[a] * dy) / pixels;
    }
    return drawn;
  }
}
