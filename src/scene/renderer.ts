// What both renderers share: the shape of a piece and the frame's numbers.

import { EXTRA } from './layouts';
import { ORDER_COUNT } from './orders';

export const PIECE_COUNT = ORDER_COUNT + EXTRA;

/** Half the width of the ground that the light and the sky cover, and their depth. */
export const REACH = 66;
export const DEPTH = 180;

/** Floats in a frame: three matrices and six vectors, as both shaders declare them. */
export const FRAME = 3 * 16 + 6 * 4;

export interface Renderer {
  readonly kind: 'WebGPU' | 'WebGL';
  resize(width: number, height: number): void;
  /** `moved` is false when no piece moved since the last frame: the shadows are still good. */
  draw(frame: Float32Array<ArrayBuffer>, pieces: Float32Array<ArrayBuffer>, moved: boolean): void;
  destroy(): void;
}

export interface Quality {
  /** Cuts in a quarter turn of a piece: in the picture, and in the two maps of shadows. */
  steps: [number, number];
  shadow: number;
  sky: number;
  shadowTaps: number;
  skyTaps: number;
}

/**
 * The piece every order is drawn with. Each vertex is a corner of a box and a direction out of it: the shaders pull the
 * corner in and push along the direction, so one mesh goes from a slice of a column, through a pebble, to a drop. `steps` is how many
 * cuts a quarter turn has.
 */
export function piece(steps: number) {
  const corners: number[] = [];
  const outward: number[] = [];
  const index: number[] = [];
  const at = new Map<string, number>();
  const signs = [-1, 1];

  /** The vertex of a corner (its three signs) that looks a, b, c steps toward each axis; they add up to `steps`. */
  const id = (corner: number[], look: number[]) => {
    const key = `${corner}|${look}`;
    let k = at.get(key);
    if (k === undefined) {
      const d = look.map((v, i) => Math.sin((Math.PI / 2) * (v / steps)) * corner[i]);
      const l = Math.hypot(...d);
      at.set(key, (k = corners.length / 3));
      corners.push(...corner);
      outward.push(...d.map((v) => v / l));
    }
    return k;
  };
  const triangle = (a: number, b: number, c: number) => {
    // Wound so that it faces out: against the sum of its directions.
    const p = [a, b, c].map((v) => [0, 1, 2].map((k) => corners[v * 3 + k] * 0.6 + outward[v * 3 + k] * 0.4));
    const e1 = p[1].map((v, k) => v - p[0][k]);
    const e2 = p[2].map((v, k) => v - p[0][k]);
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const out = [0, 1, 2].reduce((s, k) => s + n[k] * (outward[a * 3 + k] + outward[b * 3 + k] + outward[c * 3 + k]), 0);
    if (out > 0) index.push(a, b, c);
    else index.push(a, c, b);
  };
  const about = (axis: number, own: number, next: number, last: number) => {
    const v = [0, 0, 0];
    v[axis] = own;
    v[(axis + 1) % 3] = next;
    v[(axis + 2) % 3] = last;
    return v;
  };

  // The eight corners, each an eighth of a ball.
  for (const x of signs)
    for (const y of signs)
      for (const z of signs)
        for (let i = 0; i < steps; i++)
          for (let j = 0; j < steps - i; j++) {
            const v = (a: number, b: number) => id([x, y, z], [a, b, steps - a - b]);
            triangle(v(i, j), v(i + 1, j), v(i, j + 1));
            if (i + j < steps - 1) triangle(v(i + 1, j), v(i + 1, j + 1), v(i, j + 1));
          }
  for (let axis = 0; axis < 3; axis++)
    for (const u of signs) {
      // The twelve edges, each a quarter of a pipe between two corners.
      for (const v of signs)
        for (let j = 0; j < steps; j++) {
          const p = (side: number, k: number) => id(about(axis, side, u, v), about(axis, 0, k, steps - k));
          triangle(p(-1, j), p(1, j), p(1, j + 1));
          triangle(p(-1, j), p(1, j + 1), p(-1, j + 1));
        }
      // The six faces.
      const [a, b, c, d] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([v, w]) => id(about(axis, u, v, w), about(axis, steps, 0, 0)));
      triangle(a, b, c);
      triangle(a, c, d);
    }

  const vertices = new Float32Array((corners.length / 3) * 6);
  for (let i = 0; i < corners.length / 3; i++) {
    vertices.set(corners.slice(i * 3, i * 3 + 3), i * 6);
    vertices.set(outward.slice(i * 3, i * 3 + 3), i * 6 + 3);
  }
  return { vertices, index: new Uint16Array(index) };
}
