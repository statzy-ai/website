// The scene behind the page: owns the renderer, the camera, the pieces in flight and the words
// over them. The page tells it which picture to show and which part of the window to show it in.

import { PIECES, type Group, type Layout } from './layouts';
import { Flight, STRIDE } from './motion';
import { ORDER_COUNT } from './orders';
import { DEPTH, FRAME, REACH, type Quality, type Renderer } from './renderer';
import { Walls, type Wall } from './walls';
import { createWebGL } from './webgl';
import { createWebGPU } from './webgpu';
import { clamp, linear, lookAt, mix, multiply, normalize, ortho, perspective, project, type Mat4, type Vec3 } from './math';

export interface Shot {
  /** Where in the window the picture goes, in CSS pixels. */
  rect: { x: number; y: number; width: number; height: number };
  min: Vec3;
  max: Vec3;
  view: [number, number];
  /** sRGB, from 0 to 1. */
  ground: Vec3;
  night: number;
  /** The words around the picture. Nothing in the air passes behind them. */
  walls: Wall[];
}

export interface Hit {
  order: number;
  group: Group | undefined;
  groupIndex: number;
}

const TAN = Math.tan((24 * Math.PI) / 360);
const SUN = normalize([-0.5, 0.8, 0.52]);
const UP: Vec3 = [0, 1, 0];
/** Narrower than this, some labels are left out and others are shorter. */
const TIGHT = 760;

const depthRange = (from: Vec3, up: Vec3): Mat4 => {
  const eye: Vec3 = [from[0] * (DEPTH / 2), from[1] * (DEPTH / 2), from[2] * (DEPTH / 2)];
  return multiply(ortho(REACH, 0, DEPTH), lookAt(eye, [0, 0, 0], up));
};

export class Stage {
  readonly flight: Flight;
  /** Set by the page: what to show now. Read before every frame. */
  shot: () => Shot;
  /** Runs before every frame, with the seconds since the last one. */
  tick: ((now: number, dt: number) => void) | undefined;

  private walls = new Walls();
  private frame = new Float32Array(FRAME);
  private view!: Mat4;
  private eye: Vec3 = [0, 0, 0];
  private right: Vec3 = [1, 0, 0];
  private top: Vec3 = [0, 1, 0];
  private back: Vec3 = [0, 0, 1];
  private shift: [number, number] = [0, 0];
  private width = 0;
  private height = 0;
  private scale = 1;
  private slow = 0;
  private running = false;
  private last = 0;
  private dirty = true;
  private cast = true;
  private now = 0;
  private min: Vec3 = [0, 0, 0];
  private max: Vec3 = [0, 0, 0];
  private angle: [number, number] = [0, 0];
  private settled = false;
  private shownAt = -Infinity;
  /** Degrees added by the pointer. */
  private sway: [number, number] = [0, 0];
  private swayTo: [number, number] = [0, 0];
  private labels: { el: HTMLElement; at: Vec3; minor: boolean; wide: number }[] = [];
  private labelsAt = Infinity;
  private raf = 0;

  private constructor(
    private canvas: HTMLCanvasElement,
    private overlay: HTMLElement,
    private renderer: Renderer,
    first: Layout,
    shot: () => Shot,
    private still: boolean,
  ) {
    this.shot = shot;
    this.flight = new Flight(first, still);
    this.frame.set(depthRange(SUN, UP), 16);
    this.frame.set(depthRange(UP, [0, 0, -1]), 32);
    this.resize();
    this.setLabels(first, 0);
  }

  static async create(options: {
    canvas: HTMLCanvasElement;
    overlay: HTMLElement;
    first: Layout;
    shot: () => Shot;
    /** No flights and no sway, for people who asked for less motion. */
    still: boolean;
    force?: 'webgpu' | 'webgl';
  }) {
    const small = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
    const quality: Quality = small
      ? { steps: [2, 2], shadow: 1024, sky: 512, shadowTaps: 9, skyTaps: 10 }
      : { steps: [5, 2], shadow: 2048, sky: 1024, shadowTaps: 16, skyTaps: 20 };
    let { canvas } = options;
    let renderer: Renderer | null = null;
    let stage: Stage | undefined;
    if (options.force !== 'webgl') {
      renderer = await createWebGPU(canvas, quality, () => stage?.fallBack(quality)).catch(() => null);
      if (!renderer) {
        // A canvas that gave a WebGPU context, or failed to, may not give another kind.
        const fresh = canvas.cloneNode() as HTMLCanvasElement;
        canvas.replaceWith(fresh);
        canvas = fresh;
      }
    }
    renderer ??= createWebGL(canvas, quality);
    if (!renderer) return null;
    stage = new Stage(canvas, options.overlay, renderer, options.first, options.shot, options.still);
    return stage;
  }

  get kind() {
    return this.renderer.kind;
  }

  /** The graphics device went away (a driver update, a laptop changing cards). */
  private fallBack(quality: Quality) {
    const fresh = this.canvas.cloneNode() as HTMLCanvasElement;
    const next = createWebGL(fresh, quality);
    if (!next) return this.stop();
    this.canvas.replaceWith(fresh);
    this.canvas = fresh;
    this.renderer = next;
    this.resize();
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight) return;
    this.width = clientWidth;
    this.height = clientHeight;
    const ratio = Math.min(devicePixelRatio || 1, 2) * this.scale;
    this.renderer.resize(Math.round(clientWidth * ratio), Math.round(clientHeight * ratio));
    this.dirty = true;
    this.cast = true;
  }

  /** Changes the picture with nothing in between. */
  place(layout: Layout) {
    this.flight.set(layout);
    this.walls.reset();
    this.setLabels(layout, 0);
    this.settled = false;
    this.dirty = true;
    this.cast = true;
  }

  show(layout: Layout, spread = 0.75, duration = 1.25) {
    if (this.still) return this.place(layout);
    this.flight.go(layout, this.now, spread, duration);
    this.shownAt = this.now;
    this.setLabels(layout, this.now + spread + duration * 0.7);
    this.dirty = true;
  }

  /** Turns the scene a little, by the pointer: from -1 to 1. */
  lean(x: number, y: number) {
    if (!this.still) this.swayTo = [x * 7, y * -3];
  }

  touch() {
    this.dirty = true;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const loop = (ms: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (ms - this.last) / 1000);
      this.watch(ms - this.last);
      this.last = ms;
      this.render(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /** Draws fewer pixels on a machine that cannot keep up while pieces fly. */
  private watch(ms: number) {
    if (!this.flight.moving || ms > 400) return;
    this.slow = this.slow * 0.94 + (ms > 24 ? 0.06 : 0);
    if (this.slow > 0.55 && this.scale > 0.5) {
      this.scale *= 0.78;
      this.slow = 0;
      this.resize();
    }
  }

  private render(dt: number) {
    this.now += dt;
    this.tick?.(this.now, dt);
    const shot = this.shot();

    // With a new picture the camera sets off slowly: the pieces are still where the last one was.
    const lag = 0.3 + 0.9 * Math.exp((this.shownAt - this.now) / 0.35);
    const k = this.settled ? 1 - Math.exp(-dt / lag) : 1;
    let drift = 0;
    const ease = (a: number[], b: readonly number[], by: number) => {
      for (let i = 0; i < b.length; i++) {
        const d = b[i] - a[i];
        drift = Math.max(drift, Math.abs(d));
        a[i] += d * by;
      }
    };
    ease(this.min, shot.min, k);
    ease(this.max, shot.max, k);
    ease(this.angle, shot.view, k);
    ease(this.sway, this.swayTo, 1 - Math.exp(-dt / 0.45));
    this.settled = true;

    const flew = this.flight.moving;
    this.flight.step(this.now);
    if (flew) this.cast = true;

    this.aim(shot);
    const changed = this.write(shot);
    if (changed || flew || this.dirty || drift > 0.002) {
      const { out, loose, flying } = this.flight;
      const { view, right, top, width, height } = this;
      const pieces = this.walls.bend(out, loose, shot.walls, flying, { view, right, top, tan: TAN, width, height }, dt);
      this.renderer.draw(this.frame, pieces, this.cast);
      this.dirty = false;
      this.cast = false;
    }
    this.moveLabels();
  }

  /** Puts the camera where the picture fills its rectangle, and shifts the lens to center it there. */
  private aim(shot: Shot) {
    const { width, height } = this;
    const aspect = width / height;
    const az = ((this.angle[0] + this.sway[0]) * Math.PI) / 180;
    const el = (clamp(this.angle[1] + this.sway[1], 3, 86) * Math.PI) / 180;
    this.back = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
    this.right = [Math.cos(az), 0, -Math.sin(az)];
    this.top = [-Math.sin(az) * Math.sin(el), Math.cos(el), -Math.cos(az) * Math.sin(el)];

    const c = this.min.map((v, i) => (v + this.max[i]) / 2) as Vec3;
    const h = this.min.map((v, i) => (this.max[i] - v) / 2) as Vec3;
    const corners: Vec3[] = [];
    for (let i = 0; i < 8; i++) {
      const p = [i & 1 ? h[0] : -h[0], i & 2 ? h[1] : -h[1], i & 4 ? h[2] : -h[2]];
      const on = (a: Vec3) => a[0] * p[0] + a[1] * p[1] + a[2] * p[2];
      corners.push([on(this.right), on(this.top), on(this.back)]);
    }
    const size = Math.hypot(...h);
    const box = (d: number) => {
      const b = [Infinity, -Infinity, Infinity, -Infinity];
      for (const [x, y, z] of corners) {
        const w = (d - z) * TAN;
        b[0] = Math.min(b[0], x / w / aspect);
        b[1] = Math.max(b[1], x / w / aspect);
        b[2] = Math.min(b[2], y / w);
        b[3] = Math.max(b[3], y / w);
      }
      return b;
    };
    const wide = (Math.max(40, shot.rect.width) / width) * 2;
    const high = (Math.max(40, shot.rect.height) / height) * 2;
    let near = size * 1.05;
    let far = size * 40;
    for (let i = 0; i < 24; i++) {
      const d = (near + far) / 2;
      const b = box(d);
      if (b[1] - b[0] > wide || b[3] - b[2] > high) near = d;
      else far = d;
    }
    const b = box(far);
    const x = ((shot.rect.x + shot.rect.width / 2) / width) * 2 - 1;
    const y = 1 - ((shot.rect.y + shot.rect.height / 2) / height) * 2;
    this.shift = [x - (b[0] + b[1]) / 2, y - (b[2] + b[3]) / 2];
    this.eye = [c[0] + this.back[0] * far, c[1] + this.back[1] * far, c[2] + this.back[2] * far];
    this.view = multiply(
      perspective(TAN, aspect, Math.max(1, far - 140), far + 420, this.shift[0], this.shift[1]),
      lookAt(this.eye, c, UP),
    );
  }

  private write(shot: Shot) {
    const f = this.frame;
    const n = shot.night;
    const g = shot.ground.map(linear) as Vec3;
    const rest = [
      ...this.eye, 0,
      ...SUN, mix(0.98, 1.05, n),
      ...g, n,
      mix(0.42, 0.12, n), mix(0.46, 0.24, n), mix(0.45, 0.25, n), 1,
      g[0] * 0.42, g[1] * 0.42, g[2] * 0.42, 0,
      ...shot.ground, 1,
    ];
    let changed = false;
    const put = (values: number[], at: number) => {
      for (let i = 0; i < values.length; i++) {
        if (Math.abs(f[at + i] - values[i]) > 1e-5) changed = true;
        f[at + i] = values[i];
      }
    };
    put([...this.view], 0);
    put(rest, 48);
    return changed;
  }

  private setLabels(layout: Layout, at: number) {
    this.overlay.classList.remove('on');
    this.overlay.replaceChildren();
    this.labels = layout.labels.map((l) => {
      const el = document.createElement('span');
      el.className = `mark-${l.kind}${l.side ? ` to-${l.side}` : ''}`;
      if (l.kind === 'alert') {
        const icon = document.createElement('i');
        icon.setAttribute('aria-hidden', 'true');
        el.append(icon);
      }
      el.append((this.width < TIGHT && l.short) || l.text);
      this.overlay.append(el);
      return { el, at: l.at, minor: !!l.minor, wide: 0 };
    });
    // The widest ones are kept inside the window.
    for (const l of this.labels) if (l.el.classList.contains('mark-alert') || l.el.classList.contains('mark-patch')) l.wide = l.el.offsetWidth;
    this.labelsAt = at;
  }

  private moveLabels() {
    if (this.now >= this.labelsAt) {
      this.overlay.classList.add('on');
      this.labelsAt = Infinity;
    }
    const tight = this.width < TIGHT;
    for (const { el, at, minor, wide } of this.labels) {
      const [x, y] = project(this.view, at[0], at[1], at[2]);
      let left = ((x + 1) / 2) * this.width;
      if (wide) left = clamp(left, wide / 2 + 8, this.width - wide / 2 - 8);
      el.style.translate = `${left.toFixed(1)}px ${(((1 - y) / 2) * this.height).toFixed(1)}px`;
      el.hidden = minor && tight;
    }
  }

  /** The order under a point of the window, if any. */
  pick(px: number, py: number): Hit | null {
    if (!this.view) return null;
    const x = (px / this.width) * 2 - 1 - this.shift[0];
    const y = 1 - (py / this.height) * 2 - this.shift[1];
    const aspect = this.width / this.height;
    const d = [0, 1, 2].map((i) => this.right[i] * x * TAN * aspect + this.top[i] * y * TAN - this.back[i]) as Vec3;
    const { out, layout } = this.flight;
    let best = Infinity;
    let order = -1;
    for (let i = 0; i < ORDER_COUNT; i++) {
      const s = i * STRIDE;
      if (out[s + 1] < 0) continue;
      // A piece at rest is a round disc that lies along one of the three axes.
      const along = Math.abs(out[s + 6]) > 0.6 ? 0 : Math.abs(out[s + 4]) > 0.6 ? 2 : 1;
      const [u, v] = [(along + 1) % 3, (along + 2) % 3];
      const wide = out[s + 8] + 0.05;
      const ou = this.eye[u] - out[s + u];
      const ov = this.eye[v] - out[s + v];
      const a = d[u] * d[u] + d[v] * d[v];
      const b = ou * d[u] + ov * d[v];
      const root = b * b - a * (ou * ou + ov * ov - wide * wide);
      if (root < 0) continue;
      const t1 = (out[s + along] - out[s + 9] - this.eye[along]) / d[along];
      const t2 = (out[s + along] + out[s + 9] - this.eye[along]) / d[along];
      const near = Math.max((-b - Math.sqrt(root)) / a, Math.min(t1, t2));
      const far = Math.min((-b + Math.sqrt(root)) / a, Math.max(t1, t2));
      if (near <= far && near > 0 && near < best) {
        best = near;
        order = i;
      }
    }
    if (order < 0) return null;
    const groupIndex = layout.groupOf[order];
    return { order, groupIndex, group: layout.groups[groupIndex] };
  }

  destroy() {
    this.stop();
    this.renderer.destroy();
  }
}

export { PIECES };
