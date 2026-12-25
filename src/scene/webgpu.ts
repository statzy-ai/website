// Draws the pieces with WebGPU. Three passes: the depth seen from the light (a shadow that softens
// with distance), the depth seen from above (how much sky each point sees), and the picture.

import { PIECE_COUNT, DEPTH, FRAME, REACH, piece, type Quality, type Renderer } from './renderer';
import { STRIDE } from './motion';

const shader = (q: Quality) => /* wgsl */ `
struct Frame {
  view: mat4x4f,
  light: mat4x4f,
  sky: mat4x4f,
  eye: vec4f,      // position; fade distance
  sun: vec4f,      // direction to the light; strength
  ground: vec4f,   // color; night
  ambient: vec4f,  // color; shadow strength
  bounce: vec4f,   // color
  clear: vec4f,    // the ground as the canvas shows it
}
@group(0) @binding(0) var<uniform> f: Frame;
@group(0) @binding(1) var sunMap: texture_depth_2d;
@group(0) @binding(2) var skyMap: texture_depth_2d;
@group(0) @binding(3) var compare: sampler_comparison;

struct Piece {
  @location(0) corner: vec3f,
  @location(1) outward: vec3f,
  @location(2) place: vec4f,   // position; glow
  @location(3) turn: vec4f,
  @location(4) half: vec4f,    // half size; dim
  @location(5) color: vec4f,   // color; roundness
}
struct Point {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) @interpolate(flat) color: vec3f,
  @location(3) @interpolate(flat) state: vec2f,
}

fn rotate(q: vec4f, v: vec3f) -> vec3f {
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}
// Half its size. One with light on it stands out a little.
fn size(b: Piece) -> vec3f {
  let out = 1.0 + 0.14 * b.place.w;
  return b.half.xyz * vec3f(out, 1.0, out);
}
// How much of the piece is rounding, on each axis. From above a piece is always round. From 0 to 1 its rim goes from a
// clean edge, which stacks without a seam, to a full one; from 1 to 2 the ends give up their straight part too, and a
// long piece is a drop.
fn rounding(b: Piece) -> vec3f {
  let h = size(b);
  let wide = min(h.x, h.z);
  let k = b.color.w;
  let rim = mix(min(0.004, h.y), min(h.y, wide), min(k, 1.0));
  return vec3f(wide, mix(rim, h.y, max(k - 1.0, 0.0)), wide);
}
fn shape(b: Piece) -> vec3f {
  let r = rounding(b);
  return b.place.xyz + rotate(b.turn, b.corner * (size(b) - r) + b.outward * r);
}

@vertex fn pieceVertex(b: Piece) -> Point {
  var p: Point;
  p.world = shape(b);
  p.normal = rotate(b.turn, normalize(b.outward / rounding(b)));
  p.clip = f.view * vec4f(p.world, 1.0);
  p.color = b.color.rgb;
  p.state = vec2f(b.place.w, b.half.w);
  return p;
}
@vertex fn sunVertex(b: Piece) -> @builtin(position) vec4f { return f.light * vec4f(shape(b), 1.0); }
@vertex fn skyVertex(b: Piece) -> @builtin(position) vec4f { return f.sky * vec4f(shape(b), 1.0); }

fn toMap(m: mat4x4f, p: vec3f) -> vec3f {
  let c = m * vec4f(p, 1.0);
  return vec3f(c.x * 0.5 + 0.5, 0.5 - c.y * 0.5, c.z);
}
fn grain(p: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))) * 6.2831853;
}
fn disc(i: i32, n: f32, turn: f32) -> vec2f {
  let a = f32(i) * 2.3999632 + turn;
  return vec2f(cos(a), sin(a)) * sqrt((f32(i) + 0.5) / n);
}

fn sunlight(world: vec3f, normal: vec3f, turn: f32) -> f32 {
  let p = toMap(f.light, world + normal * 0.09);
  if (any(p.xy < vec2f(0.0)) || any(p.xy > vec2f(1.0))) { return 1.0; }
  let size = ${q.shadow}.0;
  // How far above is what casts the shadow? The farther, the softer.
  var above = 0.0;
  var hits = 0.0;
  for (var i = 0; i < 10; i++) {
    let uv = p.xy + disc(i, 10.0, turn) * ${(2.4 / (REACH * 2)).toFixed(5)};
    let d = textureLoad(sunMap, vec2i(clamp(uv, vec2f(0.0), vec2f(0.9999)) * size), 0);
    if (d < p.z - 0.0006) { above += d; hits += 1.0; }
  }
  if (hits == 0.0) { return 1.0; }
  let gap = (p.z - above / hits) * ${DEPTH}.0;
  let radius = clamp(gap * 0.085, 0.07, 2.4) / ${REACH * 2}.0;
  var lit = 0.0;
  for (var i = 0; i < ${q.shadowTaps}; i++) {
    lit += textureSampleCompareLevel(sunMap, compare, p.xy + disc(i, ${q.shadowTaps}.0, turn) * radius, p.z - 0.0004);
  }
  return lit / ${q.shadowTaps}.0;
}

fn skylight(world: vec3f, normal: vec3f, turn: f32) -> f32 {
  let reach = 7.0;
  let p = toMap(f.sky, world + normal * vec3f(1.1, 0.12, 1.1));
  var lit = 0.0;
  for (var i = 0; i < ${q.skyTaps}; i++) {
    let o = disc(i, ${q.skyTaps}.0, turn);
    // A tap hides the sky only if what is there rises above a cone around the point.
    let rise = length(o) * reach * 0.75 / ${DEPTH}.0;
    lit += textureSampleCompareLevel(skyMap, compare, p.xy + o * reach / ${REACH * 2}.0, p.z - rise - 0.0004);
  }
  return lit / ${q.skyTaps}.0;
}

fn encode(c: vec3f) -> vec3f {
  let v = clamp(c, vec3f(0.0), vec3f(1.0));
  return select(1.055 * pow(v, vec3f(1.0 / 2.4)) - 0.055, v * 12.92, v <= vec3f(0.0031308));
}

@fragment fn pieceColor(p: Point) -> @location(0) vec4f {
  let n = normalize(p.normal);
  let v = normalize(f.eye.xyz - p.world);
  let turn = grain(p.clip.xy);
  let facing = dot(n, f.sun.xyz);
  var sun = 0.0;
  if (facing > 0.0) { sun = sunlight(p.world, n, turn); }
  let sky = skylight(p.world, n, turn);
  let night = f.ground.w;

  let low = mix(0.62, 1.0, smoothstep(0.0, 7.0, p.world.y));
  let up = n.y * 0.5 + 0.5;
  var light = vec3f(1.0, 0.985, 0.955) * f.sun.w * max(facing, 0.0) * sun;
  light += f.ambient.rgb * mix(0.42, 1.0, up) * mix(0.3, 1.0, sky) * low;
  light += f.bounce.rgb * (1.0 - up) * mix(0.5, 1.0, sky);
  var c = p.color * light;

  // Satin: the light and a wide panel above, seen in the surface.
  let r = reflect(-v, n);
  let edge = 0.045 + 0.7 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
  let spot = smoothstep(0.86, 0.985, dot(r, f.sun.xyz)) * sun * f.sun.w * 1.7;
  let panel = smoothstep(0.05, 0.9, r.y) * mix(0.25, 1.0, sky) * mix(0.75, 0.22, night);
  c += (spot + panel) * edge;

  c += (p.color * 1.5 + 0.12) * p.state.x;
  c = mix(c, f.ground.rgb * mix(0.72, 1.0, mix(sky, 1.0, 0.4) * (0.72 + 0.28 * up)), p.state.y);
  return vec4f(encode(c), 1.0);
}

struct Floor {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
}
@vertex fn floorVertex(@builtin(vertex_index) i: u32) -> Floor {
  let c = vec2f(f32(i >> 1u), f32(i & 1u)) * 2.0 - 1.0;
  var p: Floor;
  p.world = vec3f(c.x * 400.0, 0.0, c.y * 400.0);
  p.clip = f.view * vec4f(p.world, 1.0);
  return p;
}
@fragment fn floorColor(p: Floor) -> @location(0) vec4f {
  let far = length(p.world.xz);
  var shade = 0.0;
  if (far < ${REACH}.0) {
    let turn = grain(p.clip.xy);
    let up = vec3f(0.0, 1.0, 0.0);
    let sun = sunlight(p.world, up, turn);
    let sky = skylight(p.world, up, turn);
    shade = (1.0 - mix(0.5, 1.0, sun) * mix(0.4, 1.0, sky)) * f.ambient.w;
    shade *= 1.0 - smoothstep(${REACH - 14}.0, ${REACH}.0, far);
  }
  // In the shade a colored paper gets deeper, not grayer.
  let c = pow(f.ground.rgb, vec3f(1.0 + shade * mix(1.6, 0.5, f.ground.w))) * (1.0 - shade * 0.4);
  return vec4f(encode(c), 1.0);
}
`;

export async function createWebGPU(canvas: HTMLCanvasElement, q: Quality, onLost: () => void): Promise<Renderer | null> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  // Drawn by the processor it would crawl: the page has pictures for that.
  if (!adapter || adapter.info.isFallbackAdapter) return null;
  const device = await adapter.requestDevice();
  const context = canvas.getContext('webgpu');
  if (!context) return null;

  let gone = false;
  device.lost.then(() => {
    if (!gone) onLost();
  });

  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque' });

  const module = device.createShaderModule({ code: shader(q) });
  const buffer = (data: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>, usage: number) => {
    const b = device.createBuffer({ size: (data.byteLength + 3) & ~3, usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, data);
    return b;
  };
  const mesh = (steps: number) => {
    const { vertices, index } = piece(steps);
    return { vertices: buffer(vertices, GPUBufferUsage.VERTEX), index: buffer(index, GPUBufferUsage.INDEX), count: index.length };
  };
  const fine = mesh(q.steps[0]);
  const plain = mesh(q.steps[1]);
  const pieceBuffer = device.createBuffer({
    size: PIECE_COUNT * STRIDE * 4,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  const frameBuffer = device.createBuffer({ size: FRAME * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

  const map = (size: number) =>
    device.createTexture({
      size: [size, size],
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
  const sunMap = map(q.shadow);
  const skyMap = map(q.sky);

  const frameOnly = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: {} }],
  });
  const full = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
    ],
  });
  const buffers: GPUVertexBufferLayout[] = [
    {
      arrayStride: 24,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
      ],
    },
    {
      arrayStride: STRIDE * 4,
      stepMode: 'instance',
      attributes: [2, 3, 4, 5].map((shaderLocation, k) => ({ shaderLocation, offset: k * 16, format: 'float32x4' as const })),
    },
  ];
  const depth = (entryPoint: string) =>
    device.createRenderPipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameOnly] }),
      vertex: { module, entryPoint, buffers },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less', depthBias: 1, depthBiasSlopeScale: 1.5 },
    });
  const color = (vertex: string, fragment: string, solid: boolean) =>
    device.createRenderPipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [full] }),
      vertex: { module, entryPoint: vertex, buffers: solid ? buffers : [] },
      fragment: { module, entryPoint: fragment, targets: [{ format }] },
      primitive: solid ? { topology: 'triangle-list', cullMode: 'back' } : { topology: 'triangle-strip' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
      multisample: { count: 4 },
    });
  const [sunPipeline, skyPipeline, piecePipeline, floorPipeline] = await Promise.all([
    depth('sunVertex'),
    depth('skyVertex'),
    color('pieceVertex', 'pieceColor', true),
    color('floorVertex', 'floorColor', false),
  ]);

  const frameGroup = device.createBindGroup({ layout: frameOnly, entries: [{ binding: 0, resource: { buffer: frameBuffer } }] });
  const fullGroup = device.createBindGroup({
    layout: full,
    entries: [
      { binding: 0, resource: { buffer: frameBuffer } },
      { binding: 1, resource: sunMap.createView() },
      { binding: 2, resource: skyMap.createView() },
      {
        binding: 3,
        resource: device.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' }),
      },
    ],
  });

  let picture: GPUTexture | undefined;
  let pictureDepth: GPUTexture | undefined;

  const piecesIn = (pass: GPURenderPassEncoder, pipeline: GPURenderPipeline, group: GPUBindGroup, m: typeof fine) => {
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.setVertexBuffer(0, m.vertices);
    pass.setVertexBuffer(1, pieceBuffer);
    pass.setIndexBuffer(m.index, 'uint16');
    pass.drawIndexed(m.count, PIECE_COUNT);
  };

  return {
    kind: 'WebGPU',
    resize(width, height) {
      canvas.width = width;
      canvas.height = height;
      picture?.destroy();
      pictureDepth?.destroy();
      const usage = GPUTextureUsage.RENDER_ATTACHMENT;
      picture = device.createTexture({ size: [width, height], format, sampleCount: 4, usage });
      pictureDepth = device.createTexture({ size: [width, height], format: 'depth24plus', sampleCount: 4, usage });
    },
    draw(frame, pieces, moved) {
      if (!picture || !pictureDepth) return;
      device.queue.writeBuffer(frameBuffer, 0, frame);
      device.queue.writeBuffer(pieceBuffer, 0, pieces);
      const encoder = device.createCommandEncoder();
      if (moved) {
        for (const [target, pipeline] of [
          [sunMap, sunPipeline],
          [skyMap, skyPipeline],
        ] as const) {
          const pass = encoder.beginRenderPass({
            colorAttachments: [],
            depthStencilAttachment: { view: target.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
          });
          piecesIn(pass, pipeline, frameGroup, plain);
          pass.end();
        }
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: picture.createView(),
            resolveTarget: context.getCurrentTexture().createView(),
            loadOp: 'clear',
            storeOp: 'discard',
            clearValue: { r: frame[FRAME - 4], g: frame[FRAME - 3], b: frame[FRAME - 2], a: 1 },
          },
        ],
        depthStencilAttachment: { view: pictureDepth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' },
      });
      piecesIn(pass, piecePipeline, fullGroup, fine);
      pass.setPipeline(floorPipeline);
      pass.setBindGroup(0, fullGroup);
      pass.draw(4);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
    destroy() {
      gone = true;
      device.destroy();
    },
  };
}
