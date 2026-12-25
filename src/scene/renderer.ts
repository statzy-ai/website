// What both renderers share: the shape of a block, the frame's numbers and how to pick one.

import { EXTRA } from './layouts';
import { ORDER_COUNT } from './orders';

export const BLOCK_COUNT = ORDER_COUNT + EXTRA;

/** Half the width of the ground that the light and the sky cover, and their depth. */
export const REACH = 66;
export const DEPTH = 180;

/** Floats in a frame: three matrices and six vectors, as both shaders declare them. */
export const FRAME = 3 * 16 + 6 * 4;

export interface Renderer {
  readonly kind: 'WebGPU' | 'WebGL';
  resize(width: number, height: number): void;
  /** `moved` is false when no block moved since the last frame: the shadows are still good. */
  draw(frame: Float32Array<ArrayBuffer>, blocks: Float32Array<ArrayBuffer>, moved: boolean): void;
  destroy(): void;
}

export interface Quality {
  shadow: number;
  sky: number;
  shadowTaps: number;
  skyTaps: number;
}

/** A box with its edges cut and its normals carried over the cut, which reads as a rounded edge. */
export function block() {
  const corners: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  const at = new Map<string, number>();
  for (let axis = 0; axis < 3; axis++)
    for (const side of [-1, 1])
      for (const a of [-1, 1])
        for (const b of [-1, 1]) {
          const corner = [0, 0, 0];
          corner[axis] = side;
          corner[(axis + 1) % 3] = a;
          corner[(axis + 2) % 3] = b;
          const normal = [0, 0, 0];
          normal[axis] = side;
          at.set(`${corner}|${axis}`, corners.length / 3);
          corners.push(...corner);
          normals.push(...normal);
        }
  const id = (corner: number[], axis: number) => at.get(`${corner}|${axis}`)!;
  const triangle = (a: number, b: number, c: number) => {
    // Wound so that it faces out: against the sum of its normals.
    const p = [a, b, c].map((v) => [0, 1, 2].map((k) => corners[v * 3 + k] * 0.8 + normals[v * 3 + k] * 0.2));
    const e1 = p[1].map((v, k) => v - p[0][k]);
    const e2 = p[2].map((v, k) => v - p[0][k]);
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const out = [0, 1, 2].reduce((s, k) => s + n[k] * (normals[a * 3 + k] + normals[b * 3 + k] + normals[c * 3 + k]), 0);
    if (out > 0) index.push(a, b, c);
    else index.push(a, c, b);
  };
  const make = (axis: number, side: number, a: number, b: number) => {
    const corner = [0, 0, 0];
    corner[axis] = side;
    corner[(axis + 1) % 3] = a;
    corner[(axis + 2) % 3] = b;
    return corner;
  };
  // The six faces.
  for (let axis = 0; axis < 3; axis++)
    for (const side of [-1, 1]) {
      const [a, b, c, d] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => id(make(axis, side, u, v), axis));
      triangle(a, b, c);
      triangle(a, c, d);
    }
  // The twelve edges, each between two faces.
  for (let axis = 0; axis < 3; axis++)
    for (const u of [-1, 1])
      for (const v of [-1, 1]) {
        const low = make(axis, -1, u, v);
        const high = make(axis, 1, u, v);
        const f = (axis + 1) % 3;
        const g = (axis + 2) % 3;
        triangle(id(low, f), id(high, f), id(high, g));
        triangle(id(low, f), id(high, g), id(low, g));
      }
  // The eight corners.
  for (const x of [-1, 1])
    for (const y of [-1, 1])
      for (const z of [-1, 1]) triangle(id([x, y, z], 0), id([x, y, z], 1), id([x, y, z], 2));

  const vertices = new Float32Array((corners.length / 3) * 6);
  for (let i = 0; i < corners.length / 3; i++) {
    vertices.set(corners.slice(i * 3, i * 3 + 3), i * 6);
    vertices.set(normals.slice(i * 3, i * 3 + 3), i * 6 + 3);
  }
  return { vertices, index: new Uint16Array(index) };
}
