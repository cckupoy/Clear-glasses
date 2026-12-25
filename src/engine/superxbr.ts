import { clamp16, clampCoord } from './color';
import type { PixelBuffer16 } from './types';

export interface SuperXbrOptions {
  wrappedX: boolean;
  wrappedY: boolean;
  edgeStrength: number;
  weight: number;
  antiRinging: number;
}

const LUMA_R = 0.2126;
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;

function smoothStep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1.0, Math.max(0.0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3.0 - 2.0 * t);
}

function step(y: number, x: number): number {
  return x >= y ? 1.0 : 0.0;
}

function lerp(a: number, b: number, s: number): number {
  return a + s * (b - a);
}

function diffTexel(
  y1: number,
  a1: number,
  y2: number,
  a2: number
): number {
  const minA = a1 < a2 ? a1 : a2;
  return minA * Math.abs(y1 - y2) + Math.abs(a1 - a2);
}

function pass2x(
  src: Float32Array,
  sw: number,
  sh: number,
  opts: SuperXbrOptions
): Float32Array {
  const dw = sw * 2;
  const dh = sh * 2;
  const dst = new Float32Array(dw * dh * 4);

  const w1 = (opts.weight * 1.75068) / 10.0;
  const w2 = (opts.weight * 1.29633) / 10.0 / 2.0;
  const limits = opts.edgeStrength + 0.000001;

  // PixelWeights from SuperXBR/Passes/Pass1.cs: [1, 0, 0, 0, 0, 0]
  const diagDiff = (
    c0y: number, c0a: number,
    c1y: number, c1a: number,
    c2y: number, c2a: number,
    e1y: number, e1a: number,
    e2y: number, e2a: number,
    e3y: number, e3a: number
  ): number =>
    diffTexel(c1y, c1a, c2y, c2a) +
    diffTexel(c1y, c1a, c0y, c0a) +
    diffTexel(e2y, e2a, e1y, e1a) +
    diffTexel(e2y, e2a, e3y, e3a);

  const hvDiff = (
    i1y: number, i1a: number,
    i2y: number, i2a: number,
    i3y: number, i3a: number,
    i4y: number, i4a: number,
    e1y: number, e1a: number,
    e2y: number, e2a: number,
    e3y: number, e3a: number,
    e4y: number, e4a: number
  ): number =>
    diffTexel(i1y, i1a, e1y, e1a) +
    diffTexel(i2y, i2a, e2y, e2a) +
    diffTexel(i3y, i3a, e3y, e3a) +
    diffTexel(i4y, i4a, e4y, e4a);

  const sampleIdx = (fx: number, fy: number): number => {
    const ix = clampCoord(Math.trunc(fx), sw, opts.wrappedX);
    const iy = clampCoord(Math.trunc(fy), sh, opts.wrappedY);
    return (iy * sw + ix) * 4;
  };

  const lumaAt = (idx: number): number =>
    src[idx] * LUMA_R + src[idx + 1] * LUMA_G + src[idx + 2] * LUMA_B;

  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      const targetIdx = (y * dw + x) * 4;
      const sx = x * 0.5;
      const sy = y * 0.5;
      const fracX = sx % 1.0;
      const fracY = sy % 1.0;
      const dirX = fracX - 0.5;
      const dirY = fracY - 0.5;

      if (dirX * dirY > 0.0) {
        const sIdx = sampleIdx(sx, sy);
        dst[targetIdx] = src[sIdx];
        dst[targetIdx + 1] = src[sIdx + 1];
        dst[targetIdx + 2] = src[sIdx + 2];
        dst[targetIdx + 3] = src[sIdx + 3];
        continue;
      }

      const g1x = fracX > 0.5 ? 0.5 : 0.0;
      const g1y = fracX > 0.5 ? 0.0 : 0.5;
      const g2x = fracX > 0.5 ? 0.0 : 0.5;
      const g2y = fracX > 0.5 ? 0.5 : 0.0;

      const P0 = sampleIdx(sx - 3 * g1x, sy - 3 * g1y);
      const P1 = sampleIdx(sx - 3 * g2x, sy - 3 * g2y);
      const P2 = sampleIdx(sx + 3 * g2x, sy + 3 * g2y);
      const P3 = sampleIdx(sx + 3 * g1x, sy + 3 * g1y);

      const B = sampleIdx(sx - 2 * g1x - g2x, sy - 2 * g1y - g2y);
      const C = sampleIdx(sx - g1x - 2 * g2x, sy - g1y - 2 * g2y);
      const D = sampleIdx(sx - 2 * g1x + g2x, sy - 2 * g1y + g2y);
      const E = sampleIdx(sx - g1x, sy - g1y);
      const F = sampleIdx(sx - g2x, sy - g2y);
      const G = sampleIdx(sx - g1x + 2 * g2x, sy - g1y + 2 * g2y);
      const H = sampleIdx(sx + g2x, sy + g2y);
      const I = sampleIdx(sx + g1x, sy + g1y);

      const F4 = sampleIdx(sx + g1x - 2 * g2x, sy + g1y - 2 * g2y);
      const I4 = sampleIdx(sx + 2 * g1x - g2x, sy + 2 * g1y - g2y);
      const H5 = sampleIdx(sx + g1x + 2 * g2x, sy + g1y + 2 * g2y);
      const I5 = sampleIdx(sx + 2 * g1x + g2x, sy + 2 * g1y + g2y);

      const by = lumaAt(B), ba = src[B + 3];
      const cy = lumaAt(C), ca = src[C + 3];
      const dy = lumaAt(D), da = src[D + 3];
      const ey = lumaAt(E), ea = src[E + 3];
      const fy = lumaAt(F), fa = src[F + 3];
      const gy = lumaAt(G), ga = src[G + 3];
      const hy = lumaAt(H), ha = src[H + 3];
      const iy = lumaAt(I), ia = src[I + 3];
      const f4y = lumaAt(F4), f4a = src[F4 + 3];
      const i4y = lumaAt(I4), i4a = src[I4 + 3];
      const h5y = lumaAt(H5), h5a = src[H5 + 3];
      const i5y = lumaAt(I5), i5a = src[I5 + 3];
      const p0y = lumaAt(P0), p0a = src[P0 + 3];
      const p1y = lumaAt(P1), p1a = src[P1 + 3];
      const p2y = lumaAt(P2), p2a = src[P2 + 3];
      const p3y = lumaAt(P3), p3a = src[P3 + 3];

      const dEdge =
        diagDiff(gy, ga, ey, ea, cy, ca, h5y, h5a, iy, ia, f4y, f4a) -
        diagDiff(by, ba, fy, fa, i4y, i4a, dy, da, hy, ha, i5y, i5a);

      const hvEdge =
        hvDiff(fy, fa, iy, ia, ey, ea, hy, ha, cy, ca, i5y, i5a, by, ba, h5y, h5a) -
        hvDiff(ey, ea, fy, fa, hy, ha, iy, ia, dy, da, f4y, f4a, gy, ga, i4y, i4a);

      const edgeStrength = smoothStep(0.0, limits, Math.abs(dEdge));
      const dStep = step(0.0, dEdge);
      const hvStep = step(0.0, hvEdge);

      for (let ch = 0; ch < 4; ch++) {
        const c1 =
          -w1 * src[P2 + ch] +
          (w1 + 0.5) * src[H + ch] +
          (w1 + 0.5) * src[F + ch] -
          w1 * src[P1 + ch];
        const c2 =
          -w1 * src[P0 + ch] +
          (w1 + 0.5) * src[E + ch] +
          (w1 + 0.5) * src[I + ch] -
          w1 * src[P3 + ch];
        const c3 =
          -w2 * (src[D + ch] + src[G + ch]) +
          (w2 + 0.25) * (src[E + ch] + src[H + ch]) +
          (w2 + 0.25) * (src[F + ch] + src[I + ch]) -
          w2 * (src[F4 + ch] + src[I4 + ch]);
        const c4 =
          -w2 * (src[C + ch] + src[B + ch]) +
          (w2 + 0.25) * (src[F + ch] + src[E + ch]) +
          (w2 + 0.25) * (src[I + ch] + src[H + ch]) -
          w2 * (src[I5 + ch] + src[H5 + ch]);

        let color = lerp(lerp(c1, c2, dStep), lerp(c3, c4, hvStep), 1.0 - edgeStrength);

        const ring =
          (1.0 - opts.antiRinging) *
          lerp(
            (src[P2 + ch] - src[H + ch]) * (src[F + ch] - src[P1 + ch]),
            (src[P0 + ch] - src[E + ch]) * (src[I + ch] - src[P3 + ch]),
            dStep
          );
        const minS = Math.min(src[E + ch], src[F + ch], src[H + ch], src[I + ch]) + ring;
        const maxS = Math.max(src[E + ch], src[F + ch], src[H + ch], src[I + ch]) - ring;
        const lo = Math.min(minS, maxS);
        const hi = Math.max(minS, maxS);
        if (color < lo) color = lo;
        if (color > hi) color = hi;
        if (color < 0.0) color = 0.0;
        if (color > 1.0) color = 1.0;

        dst[targetIdx + ch] = color;
      }
      // Keep unused ref usage explicit? All referenced:
      void p0y; void p0a; void p1y; void p1a; void p2y; void p2a; void p3y; void p3a;
    }
  }

  return dst;
}

/**
 * Port of SpriteMaster/Resample/Scalers/SuperXBR (Pass1).
 * Supports power-of-two scaling (2x, 4x).
 */
export function scaleSuperXBR(
  source: PixelBuffer16,
  scale: number,
  opts: SuperXbrOptions
): PixelBuffer16 {
  const passes = scale >= 4 ? 2 : 1;
  let w = source.width;
  let h = source.height;
  let cur: Float32Array = new Float32Array(source.data.length);
  for (let i = 0; i < source.data.length; i++) {
    cur[i] = source.data[i] / 65535.0;
  }

  for (let p = 0; p < passes; p++) {
    cur = pass2x(cur, w, h, opts);
    w *= 2;
    h *= 2;
  }

  const out = new Uint16Array(cur.length);
  for (let i = 0; i < cur.length; i++) {
    out[i] = clamp16(Math.round(cur[i] * 65535.0));
  }
  return { width: w, height: h, data: out };
}
