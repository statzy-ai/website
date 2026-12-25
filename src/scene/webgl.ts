// The same picture with WebGL 2, for browsers without WebGPU. The shaders follow webgpu.ts line by
// line: a change in one goes in the other.

import { PIECE_COUNT, DEPTH, REACH, piece, type Quality, type Renderer } from './renderer';
import { STRIDE } from './motion';

const shared = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
layout(std140) uniform Frame {
  mat4 view;
  mat4 light;
  mat4 sky;
  vec4 eye;
  vec4 sun;
  vec4 ground;
  vec4 ambient;
  vec4 bounce;
  vec4 clear;
} f;
`;

const pieceShape = /* glsl */ `
layout(location = 0) in vec3 corner;
layout(location = 1) in vec3 outward;
layout(location = 2) in vec4 place;
layout(location = 3) in vec4 turn;
layout(location = 4) in vec4 halfSize;
layout(location = 5) in vec4 color;
vec3 rotate(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec3 size() {
  float grown = 1.0 + 0.14 * place.w;
  return halfSize.xyz * vec3(grown, 1.0, grown);
}
vec3 rounding() {
  vec3 h = size();
  float wide = min(h.x, h.z);
  float k = color.w;
  float rim = mix(min(0.004, h.y), min(h.y, wide), min(k, 1.0));
  return vec3(wide, mix(rim, h.y, max(k - 1.0, 0.0)), wide);
}
vec3 shape() {
  vec3 r = rounding();
  return place.xyz + rotate(turn, corner * (size() - r) + outward * r);
}
// The matrices give a depth from 0 to 1; WebGL clips from -1 to 1.
vec4 clip(vec4 p) { return vec4(p.xy, p.z * 2.0 - p.w, p.w); }
`;

const pieceVertex = `${shared}${pieceShape}
out vec3 world;
out vec3 side;
flat out vec3 paint;
flat out vec2 state;
void main() {
  world = shape();
  side = rotate(turn, normalize(outward / rounding()));
  paint = color.rgb;
  state = vec2(place.w, halfSize.w);
  gl_Position = clip(f.view * vec4(world, 1.0));
}`;

const depthVertex = (map: 'light' | 'sky') => `${shared}${pieceShape}
void main() { gl_Position = clip(f.${map} * vec4(shape(), 1.0)); }`;

const nothing = `#version 300 es
precision mediump float;
void main() {}`;

const lights = (q: Quality) => /* glsl */ `${shared}
uniform sampler2DShadow sunMap;
uniform highp sampler2D sunDepth;
uniform sampler2DShadow skyMap;
out vec4 result;
vec3 toMap(mat4 m, vec3 p) {
  vec4 c = m * vec4(p, 1.0);
  return vec3(c.xy * 0.5 + 0.5, c.z);
}
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) * 6.2831853; }
vec2 disc(int i, float n, float turn) {
  float a = float(i) * 2.3999632 + turn;
  return vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / n);
}
float sunlight(vec3 world, vec3 normal, float turn) {
  vec3 p = toMap(f.light, world + normal * 0.09);
  if (any(lessThan(p.xy, vec2(0.0))) || any(greaterThan(p.xy, vec2(1.0)))) return 1.0;
  float above = 0.0;
  float hits = 0.0;
  for (int i = 0; i < 10; i++) {
    vec2 uv = p.xy + disc(i, 10.0, turn) * ${(2.4 / (REACH * 2)).toFixed(5)};
    float d = textureLod(sunDepth, uv, 0.0).r;
    if (d < p.z - 0.0006) { above += d; hits += 1.0; }
  }
  if (hits == 0.0) return 1.0;
  float gap = (p.z - above / hits) * ${DEPTH}.0;
  float radius = clamp(gap * 0.085, 0.07, 2.4) / ${REACH * 2}.0;
  float lit = 0.0;
  for (int i = 0; i < ${q.shadowTaps}; i++)
    lit += textureLod(sunMap, vec3(p.xy + disc(i, ${q.shadowTaps}.0, turn) * radius, p.z - 0.0004), 0.0);
  return lit / ${q.shadowTaps}.0;
}
float skylight(vec3 world, vec3 normal, float turn) {
  float reach = 7.0;
  vec3 p = toMap(f.sky, world + normal * vec3(1.1, 0.12, 1.1));
  float lit = 0.0;
  for (int i = 0; i < ${q.skyTaps}; i++) {
    vec2 o = disc(i, ${q.skyTaps}.0, turn);
    float rise = length(o) * reach * 0.75 / ${DEPTH}.0;
    lit += textureLod(skyMap, vec3(p.xy + o * reach / ${REACH * 2}.0, p.z - rise - 0.0004), 0.0);
  }
  return lit / ${q.skyTaps}.0;
}
vec3 encode(vec3 c) {
  vec3 v = clamp(c, 0.0, 1.0);
  return mix(1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, v * 12.92, vec3(lessThanEqual(v, vec3(0.0031308))));
}
`;

const pieceColor = (q: Quality) => /* glsl */ `${lights(q)}
in vec3 world;
in vec3 side;
flat in vec3 paint;
flat in vec2 state;
void main() {
  vec3 n = normalize(side);
  vec3 v = normalize(f.eye.xyz - world);
  float turn = grain(gl_FragCoord.xy);
  float facing = dot(n, f.sun.xyz);
  float sun = facing > 0.0 ? sunlight(world, n, turn) : 0.0;
  float sky = skylight(world, n, turn);
  float night = f.ground.w;

  float low = mix(0.62, 1.0, smoothstep(0.0, 7.0, world.y));
  float up = n.y * 0.5 + 0.5;
  vec3 light = vec3(1.0, 0.985, 0.955) * f.sun.w * max(facing, 0.0) * sun;
  light += f.ambient.rgb * mix(0.42, 1.0, up) * mix(0.3, 1.0, sky) * low;
  light += f.bounce.rgb * (1.0 - up) * mix(0.5, 1.0, sky);
  vec3 c = paint * light;

  vec3 r = reflect(-v, n);
  float edge = 0.045 + 0.7 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
  float spot = smoothstep(0.86, 0.985, dot(r, f.sun.xyz)) * sun * f.sun.w * 1.7;
  float panel = smoothstep(0.05, 0.9, r.y) * mix(0.25, 1.0, sky) * mix(0.75, 0.22, night);
  c += (spot + panel) * edge;

  c += (paint * 1.5 + 0.12) * state.x;
  c = mix(c, f.ground.rgb * mix(0.72, 1.0, mix(sky, 1.0, 0.4) * (0.72 + 0.28 * up)), state.y);
  result = vec4(encode(c), 1.0);
}`;

const floorVertex = `${shared}
out vec3 world;
void main() {
  vec2 c = vec2(float(gl_VertexID >> 1), float(gl_VertexID & 1)) * 2.0 - 1.0;
  world = vec3(c.x * 400.0, 0.0, c.y * 400.0);
  vec4 p = f.view * vec4(world, 1.0);
  gl_Position = vec4(p.xy, p.z * 2.0 - p.w, p.w);
}`;

const floorColor = (q: Quality) => /* glsl */ `${lights(q)}
in vec3 world;
void main() {
  float far = length(world.xz);
  float shade = 0.0;
  if (far < ${REACH}.0) {
    float turn = grain(gl_FragCoord.xy);
    vec3 up = vec3(0.0, 1.0, 0.0);
    float sun = sunlight(world, up, turn);
    float sky = skylight(world, up, turn);
    shade = (1.0 - mix(0.5, 1.0, sun) * mix(0.4, 1.0, sky)) * f.ambient.w;
    shade *= 1.0 - smoothstep(${REACH - 14}.0, ${REACH}.0, far);
  }
  vec3 c = pow(f.ground.rgb, vec3(1.0 + shade * mix(1.6, 0.5, f.ground.w))) * (1.0 - shade * 0.4);
  result = vec4(encode(c), 1.0);
}`;

export function createWebGL(canvas: HTMLCanvasElement, q: Quality): Renderer | null {
  const gl = canvas.getContext('webgl2', {
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    // Drawn by the processor it would crawl: the page has pictures for that.
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl) return null;
  // Some browsers draw by software without calling it a caveat.
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  if (info && /swiftshader|llvmpipe|software|basic render/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))) return null;

  const program = (vertex: string, fragment: string) => {
    const p = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const logs = gl.getAttachedShaders(p)!.map((s) => gl.getShaderInfoLog(s));
      throw new Error(`Shader: ${gl.getProgramInfoLog(p)} ${logs.join(' ')}`);
    }
    gl.uniformBlockBinding(p, gl.getUniformBlockIndex(p, 'Frame'), 0);
    gl.useProgram(p);
    ['sunMap', 'sunDepth', 'skyMap'].forEach((name, unit) => gl.uniform1i(gl.getUniformLocation(p, name), unit));
    return p;
  };

  let programs: WebGLProgram[];
  try {
    programs = [
      program(depthVertex('light'), nothing),
      program(depthVertex('sky'), nothing),
      program(pieceVertex, pieceColor(q)),
      program(floorVertex, floorColor(q)),
    ];
  } catch (e) {
    console.warn(e);
    return null;
  }
  const [sunProgram, skyProgram, pieceProgram, floorProgram] = programs;

  const frameBuffer = gl.createBuffer();
  gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, frameBuffer);

  const pieceBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, pieceBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, PIECE_COUNT * STRIDE * 4, gl.DYNAMIC_DRAW);
  const mesh = (steps: number) => {
    const { vertices, index } = piece(steps);
    const array = gl.createVertexArray();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.bindBuffer(gl.ARRAY_BUFFER, pieceBuffer);
    for (let k = 0; k < 4; k++) {
      gl.enableVertexAttribArray(2 + k);
      gl.vertexAttribPointer(2 + k, 4, gl.FLOAT, false, STRIDE * 4, k * 16);
      gl.vertexAttribDivisor(2 + k, 1);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    return { array, count: index.length };
  };
  const fine = mesh(q.steps[0]);
  const rough = mesh(q.steps[1]);
  const empty = gl.createVertexArray();

  const map = (size: number) => {
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT32F, size, size);
    const target = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
    gl.drawBuffers([gl.NONE]);
    return { size, texture, target };
  };
  const sunMap = map(q.shadow);
  const skyMap = map(q.sky);

  // The light's map is read twice: compared, for the shadow, and as it is, to measure the distance.
  const sampler = (compare: boolean) => {
    const s = gl.createSampler()!;
    const filter = compare ? gl.LINEAR : gl.NEAREST;
    gl.samplerParameteri(s, gl.TEXTURE_MIN_FILTER, filter);
    gl.samplerParameteri(s, gl.TEXTURE_MAG_FILTER, filter);
    gl.samplerParameteri(s, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.samplerParameteri(s, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.samplerParameteri(s, gl.TEXTURE_COMPARE_MODE, compare ? gl.COMPARE_REF_TO_TEXTURE : gl.NONE);
    gl.samplerParameteri(s, gl.TEXTURE_COMPARE_FUNC, gl.LESS);
    return s;
  };
  const compared = sampler(true);
  const plain = sampler(false);

  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);

  return {
    kind: 'WebGL',
    resize(width, height) {
      canvas.width = width;
      canvas.height = height;
    },
    draw(frame, pieces, moved) {
      gl.bindBuffer(gl.UNIFORM_BUFFER, frameBuffer);
      gl.bufferData(gl.UNIFORM_BUFFER, frame, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, pieceBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, pieces, gl.DYNAMIC_DRAW);

      if (moved) {
        gl.bindVertexArray(rough.array);
        for (let unit = 0; unit < 3; unit++) {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, null);
        }
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1.5, 1);
        for (const [m, p] of [
          [sunMap, sunProgram],
          [skyMap, skyProgram],
        ] as const) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, m.target);
          gl.viewport(0, 0, m.size, m.size);
          gl.clear(gl.DEPTH_BUFFER_BIT);
          gl.useProgram(p);
          gl.drawElementsInstanced(gl.TRIANGLES, rough.count, gl.UNSIGNED_SHORT, 0, PIECE_COUNT);
        }
        gl.disable(gl.POLYGON_OFFSET_FILL);
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      const c = frame.length - 4;
      gl.clearColor(frame[c], frame[c + 1], frame[c + 2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      [
        [sunMap.texture, compared],
        [sunMap.texture, plain],
        [skyMap.texture, compared],
      ].forEach(([texture, s], unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture as WebGLTexture);
        gl.bindSampler(unit, s as WebGLSampler);
      });
      gl.useProgram(pieceProgram);
      gl.bindVertexArray(fine.array);
      gl.drawElementsInstanced(gl.TRIANGLES, fine.count, gl.UNSIGNED_SHORT, 0, PIECE_COUNT);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(floorProgram);
      gl.bindVertexArray(empty);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.enable(gl.CULL_FACE);
    },
    destroy() {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
