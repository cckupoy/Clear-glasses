import { clampCoord, colorDistance, getLuminanceWeights, pixelsEqual } from './color';
import type { PixelBuffer16 } from './types';

export interface XbrzOptions {
  wrappedX: boolean;
  wrappedY: boolean;
  hasAlpha: boolean;
  gammaCorrected: boolean;
  luminanceWeight: number;
  equalColorTolerance: number;
  dominantDirectionThreshold: number;
  steepDirectionThreshold: number;
  centerDirectionBias: number;
  useRedmean: boolean;
}

const MAX_SCALE = 6;
const MAX_SCALE_SQ = MAX_SCALE * MAX_SCALE;
const MAX_ROTATIONS = 4;

// Precomputed rotation indices for 3x3 kernel (matching Rotator.cs)
const ROTATOR: Int32Array = (() => {
  const arr = new Int32Array(9 * MAX_ROTATIONS);
  let rot = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  for (let r = 0; r < MAX_ROTATIONS; r++) {
    for (let pos = 0; pos < 9; pos++) {
      arr[pos * MAX_ROTATIONS + r] = rot[pos];
    }
    const next = new Array<number>(9);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        next[i * 3 + j] = rot[(2 - j) * 3 + i];
      }
    }
    rot = next;
  }
  return arr;
})();

// Precomputed output matrix rotation coordinates (matching OutputMatrix.cs)
interface IntPair {
  i: number;
  j: number;
}

function buildMatrixRotation(rotDeg: number, i: number, j: number, n: number): IntPair {
  if (rotDeg === 0) return { i, j };
  const old = buildMatrixRotation(rotDeg - 1, i, j, n);
  return { i: n - 1 - old.j, j: old.i };
}

const MATRIX_ROT_I = new Int32Array((MAX_SCALE - 1) * MAX_SCALE_SQ * MAX_ROTATIONS);
const MATRIX_ROT_J = new Int32Array((MAX_SCALE - 1) * MAX_SCALE_SQ * MAX_ROTATIONS);

for (let n = 2; n <= MAX_SCALE; n++) {
  for (let r = 0; r < MAX_ROTATIONS; r++) {
    const nr = (n - 2) * MAX_ROTATIONS * MAX_SCALE_SQ + r * MAX_SCALE_SQ;
    for (let i = 0; i < MAX_SCALE; i++) {
      for (let j = 0; j < MAX_SCALE; j++) {
        const pair = buildMatrixRotation(r, i, j, n);
        MATRIX_ROT_I[nr + i * MAX_SCALE + j] = pair.i;
        MATRIX_ROT_J[nr + i * MAX_SCALE + j] = pair.j;
      }
    }
  }
}

const enum BlendType {
  None = 0,
  Normal = 1,
  Dominant = 2,
}

function rotateBlend(b: number, rotDeg: number): number {
  const l = rotDeg << 1;
  const r = 8 - l;
  return ((b << l) | (b >> r)) & 0xff;
}

function alphaBlend(
  dst: Uint16Array,
  dstIdx: number,
  src: Uint16Array,
  srcIdx: number,
  n: number,
  m: number
): void {
  const mn = m - n;
  dst[dstIdx] = Math.trunc((src[srcIdx] * n + dst[dstIdx] * mn) / m);
  dst[dstIdx + 1] = Math.trunc((src[srcIdx + 1] * n + dst[dstIdx + 1] * mn) / m);
  dst[dstIdx + 2] = Math.trunc((src[srcIdx + 2] * n + dst[dstIdx + 2] * mn) / m);
  dst[dstIdx + 3] = Math.trunc((src[srcIdx + 3] * n + dst[dstIdx + 3] * mn) / m);
}

function setPx(dst: Uint16Array, dstIdx: number, src: Uint16Array, srcIdx: number): void {
  dst[dstIdx] = src[srcIdx];
  dst[dstIdx + 1] = src[srcIdx + 1];
  dst[dstIdx + 2] = src[srcIdx + 2];
  dst[dstIdx + 3] = src[srcIdx + 3];
}

function applyScalerBlend(
  scale: number,
  mode: 'shallow' | 'steep' | 'steepAndShallow' | 'diagonal' | 'corner',
  dst: Uint16Array,
  baseIdx: number,
  outWidth: number,
  nRow: number,
  src: Uint16Array,
  pxIdx: number
): void {
  const at = (i: number, j: number): number => {
    const pos = nRow + i * MAX_SCALE + j;
    const ri = MATRIX_ROT_I[pos];
    const rj = MATRIX_ROT_J[pos];
    return (baseIdx + rj + ri * outWidth) * 4;
  };
  const blend = (n: number, m: number, i: number, j: number) =>
    alphaBlend(dst, at(i, j), src, pxIdx, n, m);
  const put = (i: number, j: number) => setPx(dst, at(i, j), src, pxIdx);

  if (scale === 2) {
    if (mode === 'shallow') {
      blend(1, 4, 1, 0);
      blend(3, 4, 1, 1);
    } else if (mode === 'steep') {
      blend(1, 4, 0, 1);
      blend(3, 4, 1, 1);
    } else if (mode === 'steepAndShallow') {
      blend(1, 4, 1, 0);
      blend(1, 4, 0, 1);
      blend(5, 6, 1, 1);
    } else if (mode === 'diagonal') {
      blend(1, 2, 1, 1);
    } else {
      blend(43, 200, 1, 1);
    }
    return;
  }

  if (scale === 3) {
    if (mode === 'shallow') {
      blend(1, 4, 2, 0);
      blend(1, 4, 1, 2);
      blend(3, 4, 2, 1);
      put(2, 2);
    } else if (mode === 'steep') {
      blend(1, 4, 0, 2);
      blend(1, 4, 2, 1);
      blend(3, 4, 1, 2);
      put(2, 2);
    } else if (mode === 'steepAndShallow') {
      blend(1, 4, 2, 0);
      blend(1, 4, 0, 2);
      blend(3, 4, 2, 1);
      blend(3, 4, 1, 2);
      put(2, 2);
    } else if (mode === 'diagonal') {
      blend(1, 8, 1, 2);
      blend(1, 8, 2, 1);
      blend(7, 8, 2, 2);
    } else {
      blend(91, 200, 2, 2);
      blend(3, 200, 2, 1);
      blend(3, 200, 1, 2);
    }
    return;
  }

  if (scale === 4) {
    if (mode === 'shallow') {
      blend(1, 4, 3, 0);
      blend(1, 4, 2, 2);
      blend(3, 4, 3, 1);
      blend(3, 4, 2, 3);
      put(3, 2);
      put(3, 3);
    } else if (mode === 'steep') {
      blend(1, 4, 0, 3);
      blend(1, 4, 2, 2);
      blend(3, 4, 1, 3);
      blend(3, 4, 3, 2);
      put(2, 3);
      put(3, 3);
    } else if (mode === 'steepAndShallow') {
      blend(3, 4, 3, 1);
      blend(3, 4, 1, 3);
      blend(1, 4, 3, 0);
      blend(1, 4, 0, 3);
      blend(1, 3, 2, 2);
      put(3, 3);
      put(3, 2);
      put(2, 3);
    } else if (mode === 'diagonal') {
      blend(1, 2, 3, 2);
      blend(1, 2, 2, 3);
      put(3, 3);
    } else {
      blend(137, 200, 3, 3);
      blend(17, 200, 3, 2);
      blend(17, 200, 2, 3);
    }
    return;
  }

  if (scale === 5) {
    if (mode === 'shallow') {
      blend(1, 4, 4, 0);
      blend(1, 4, 3, 2);
      blend(1, 4, 2, 4);
      blend(3, 4, 4, 1);
      blend(3, 4, 3, 3);
      put(4, 2);
      put(4, 3);
      put(4, 4);
      put(3, 4);
    } else if (mode === 'steep') {
      blend(1, 4, 0, 4);
      blend(1, 4, 2, 3);
      blend(1, 4, 4, 2);
      blend(3, 4, 1, 4);
      blend(3, 4, 3, 3);
      put(2, 4);
      put(3, 4);
      put(4, 4);
      put(4, 3);
    } else if (mode === 'steepAndShallow') {
      blend(1, 4, 0, 4);
      blend(1, 4, 2, 3);
      blend(3, 4, 1, 4);
      blend(1, 4, 4, 0);
      blend(1, 4, 3, 2);
      blend(3, 4, 4, 1);
      blend(2, 3, 3, 3);
      put(2, 4);
      put(3, 4);
      put(4, 4);
      put(4, 2);
      put(4, 3);
    } else if (mode === 'diagonal') {
      blend(1, 8, 4, 2);
      blend(1, 8, 3, 3);
      blend(1, 8, 2, 4);
      blend(7, 8, 4, 3);
      blend(7, 8, 3, 4);
      put(4, 4);
    } else {
      blend(173, 200, 4, 4);
      blend(46, 200, 4, 3);
      blend(46, 200, 3, 4);
      blend(3, 200, 4, 2);
      blend(3, 200, 2, 4);
    }
    return;
  }

  // scale === 6
  if (mode === 'shallow') {
    blend(1, 4, 5, 0);
    blend(1, 4, 4, 2);
    blend(1, 4, 3, 4);
    blend(3, 4, 5, 1);
    blend(3, 4, 4, 3);
    blend(3, 4, 3, 5);
    put(5, 2);
    put(5, 3);
    put(5, 4);
    put(5, 5);
    put(4, 4);
    put(4, 5);
  } else if (mode === 'steep') {
    blend(1, 4, 0, 5);
    blend(1, 4, 2, 4);
    blend(1, 4, 4, 3);
    blend(3, 4, 1, 5);
    blend(3, 4, 3, 4);
    blend(3, 4, 5, 3);
    put(2, 5);
    put(3, 5);
    put(4, 5);
    put(5, 5);
    put(4, 4);
    put(5, 4);
  } else if (mode === 'steepAndShallow') {
    blend(1, 4, 0, 5);
    blend(1, 4, 2, 4);
    blend(3, 4, 1, 5);
    blend(3, 4, 3, 4);
    blend(1, 4, 5, 0);
    blend(1, 4, 4, 2);
    blend(3, 4, 5, 1);
    blend(3, 4, 4, 3);
    put(2, 5);
    put(3, 5);
    put(4, 5);
    put(5, 5);
    put(4, 4);
    put(5, 4);
    put(5, 2);
    put(5, 3);
  } else if (mode === 'diagonal') {
    blend(1, 2, 5, 3);
    blend(1, 2, 4, 4);
    blend(1, 2, 3, 5);
    put(4, 5);
    put(5, 5);
    put(5, 4);
  } else {
    blend(194, 200, 5, 5);
    blend(85, 200, 4, 5);
    blend(85, 200, 5, 4);
    blend(11, 200, 5, 3);
    blend(11, 200, 3, 5);
  }
}

/**
 * Port of SpriteMaster/Resample/Scalers/xBRZ/Scaler.cs
 * Supports 2x, 3x, 4x, 5x, 6x.
 */
export function scaleXBRZ(source: PixelBuffer16, rawScale: number, opts: XbrzOptions): PixelBuffer16 {
  const scale = Math.min(MAX_SCALE, Math.max(2, Math.round(rawScale)));
  const { width: sw, height: sh, data: src } = source;
  const dw = sw * scale;
  const dh = sh * scale;
  const dst = new Uint16Array(dw * dh * 4);

  if (sw <= 0 || sh <= 0) {
    return { width: dw, height: dh, data: dst };
  }

  const { lumWeight, chrWeight } = getLuminanceWeights(opts.luminanceWeight);
  const tolerance16 = opts.equalColorTolerance << 8;
  const linear = !opts.gammaCorrected;

  const dist = (idx1: number, idx2: number): number =>
    colorDistance(src, idx1, idx2, opts.useRedmean, linear, opts.hasAlpha, lumWeight, chrWeight);

  const isEq = (idx1: number, idx2: number): boolean => dist(idx1, idx2) < tolerance16;

  // Scratch kernel4x4 indices (multiple of 4)
  const ker4 = new Int32Array(16);
  // Scratch kernel3x3 indices (multiple of 4)
  const ker3 = new Int32Array(9);

  const preProcessCorners = (): [number, number, number, number] => {
    const b = ker4[1], c = ker4[2];
    const e = ker4[4], f = ker4[5], g = ker4[6], h = ker4[7];
    const i = ker4[8], j = ker4[9], k = ker4[10], l = ker4[11];
    const n = ker4[13], o = ker4[14];

    if (
      (pixelsEqual(src, f, g) && pixelsEqual(src, j, k)) ||
      (pixelsEqual(src, f, j) && pixelsEqual(src, g, k))
    ) {
      return [BlendType.None, BlendType.None, BlendType.None, BlendType.None];
    }

    const jg =
      dist(i, f) +
      dist(f, c) +
      dist(n, k) +
      dist(k, h) +
      Math.round(opts.centerDirectionBias * dist(j, g));
    const fk =
      dist(e, j) +
      dist(j, o) +
      dist(b, g) +
      dist(g, l) +
      Math.round(opts.centerDirectionBias * dist(f, k));

    let resF = BlendType.None;
    let resG = BlendType.None;
    let resJ = BlendType.None;
    let resK = BlendType.None;

    if (jg < fk) {
      const dom =
        Math.round(opts.dominantDirectionThreshold * jg) < fk
          ? BlendType.Dominant
          : BlendType.Normal;
      if (!pixelsEqual(src, f, g) && !pixelsEqual(src, f, j)) resF = dom;
      if (!pixelsEqual(src, k, j) && !pixelsEqual(src, k, g)) resK = dom;
    } else if (fk < jg) {
      const dom =
        Math.round(opts.dominantDirectionThreshold * fk) < jg
          ? BlendType.Dominant
          : BlendType.Normal;
      if (!pixelsEqual(src, j, f) && !pixelsEqual(src, j, k)) resJ = dom;
      if (!pixelsEqual(src, g, f) && !pixelsEqual(src, g, k)) resG = dom;
    }

    return [resF, resG, resJ, resK];
  };

  const preProcBuffer = new Uint8Array(sw);
  const scaleBaseN = (scale - 2) * MAX_ROTATIONS * MAX_SCALE_SQ;
  const targetStride = dw * scale;

  const fillKer4 = (y: number, x: number) => {
    const sM1 = clampCoord(y - 1, sh, opts.wrappedY) * sw;
    const s0 = clampCoord(y, sh, opts.wrappedY) * sw;
    const sP1 = clampCoord(y + 1, sh, opts.wrappedY) * sw;
    const sP2 = clampCoord(y + 2, sh, opts.wrappedY) * sw;

    const xM1 = clampCoord(x - 1, sw, opts.wrappedX);
    const x0 = clampCoord(x, sw, opts.wrappedX);
    const xP1 = clampCoord(x + 1, sw, opts.wrappedX);
    const xP2 = clampCoord(x + 2, sw, opts.wrappedX);

    ker4[0] = (sM1 + xM1) * 4;
    ker4[1] = (sM1 + x0) * 4;
    ker4[2] = (sM1 + xP1) * 4;
    ker4[3] = (sM1 + xP2) * 4;

    ker4[4] = (s0 + xM1) * 4;
    ker4[5] = (s0 + x0) * 4;
    ker4[6] = (s0 + xP1) * 4;
    ker4[7] = (s0 + xP2) * 4;

    ker4[8] = (sP1 + xM1) * 4;
    ker4[9] = (sP1 + x0) * 4;
    ker4[10] = (sP1 + xP1) * 4;
    ker4[11] = (sP1 + xP2) * 4;

    ker4[12] = (sP2 + xM1) * 4;
    ker4[13] = (sP2 + x0) * 4;
    ker4[14] = (sP2 + xP1) * 4;
    ker4[15] = (sP2 + xP2) * 4;
  };

  // Initialize preProcBuffer for y = -1
  for (let x = 0; x < sw; x++) {
    fillKer4(-1, x);
    const [, , resJ, resK] = preProcessCorners();
    preProcBuffer[x] |= resJ << 2; // SetTopR
    const nextIdx = x + 1 < sw ? x + 1 : opts.wrappedX ? 0 : x;
    preProcBuffer[nextIdx] |= resK; // SetTopL
  }

  for (let y = 0; y < sh; y++) {
    let targetIndex = y * targetStride;
    let blendXY1 = 0;

    for (let x = 0; x < sw; x++, targetIndex += scale) {
      fillKer4(y, x);
      const [resF, resG, resJ, resK] = preProcessCorners();

      let blendXY = preProcBuffer[x];
      blendXY |= resF << 4; // SetBottomR
      blendXY1 |= resJ << 2; // SetTopR
      preProcBuffer[x] = blendXY1;

      blendXY1 = 0;
      blendXY1 |= resK; // SetTopL

      const nextIdx = x + 1 < sw ? x + 1 : opts.wrappedX ? 0 : x;
      preProcBuffer[nextIdx] |= resG << 6; // SetBottomL

      // Fill block with source pixel color
      const centerIdx = ker4[5];
      const cr = src[centerIdx];
      const cg = src[centerIdx + 1];
      const cb = src[centerIdx + 2];
      const ca = src[centerIdx + 3];

      let fillOffset = targetIndex;
      for (let by = 0; by < scale; by++, fillOffset += dw) {
        let pIdx = fillOffset * 4;
        for (let bx = 0; bx < scale; bx++, pIdx += 4) {
          dst[pIdx] = cr;
          dst[pIdx + 1] = cg;
          dst[pIdx + 2] = cb;
          dst[pIdx + 3] = ca;
        }
      }

      if (blendXY === 0) continue;

      ker3[0] = ker4[0];
      ker3[1] = ker4[1];
      ker3[2] = ker4[2];
      ker3[3] = ker4[4];
      ker3[4] = ker4[5];
      ker3[5] = ker4[6];
      ker3[6] = ker4[8];
      ker3[7] = ker4[9];
      ker3[8] = ker4[10];

      for (let rotDeg = 0; rotDeg < 4; rotDeg++) {
        const blend = rotateBlend(blendXY, rotDeg);
        const bottomR = (blend >> 4) & 0x3;
        if (bottomR === BlendType.None) continue;

        const topR = (blend >> 2) & 0x3;
        const bottomL = (blend >> 6) & 0x3;

        const b = ker3[ROTATOR[(1 << 2) + rotDeg]];
        const c = ker3[ROTATOR[(2 << 2) + rotDeg]];
        const d = ker3[ROTATOR[(3 << 2) + rotDeg]];
        const e = ker3[ROTATOR[(4 << 2) + rotDeg]];
        const f = ker3[ROTATOR[(5 << 2) + rotDeg]];
        const g = ker3[ROTATOR[(6 << 2) + rotDeg]];
        const h = ker3[ROTATOR[(7 << 2) + rotDeg]];
        const i = ker3[ROTATOR[(8 << 2) + rotDeg]];

        let doLineBlend: boolean;
        if (bottomR >= BlendType.Dominant) {
          doLineBlend = true;
        } else if (topR !== BlendType.None && !isEq(e, g)) {
          doLineBlend = false;
        } else if (bottomL !== BlendType.None && !isEq(e, c)) {
          doLineBlend = false;
        } else if (isEq(g, h) && isEq(h, i) && isEq(i, f) && isEq(f, c) && !isEq(e, i)) {
          doLineBlend = false;
        } else {
          doLineBlend = true;
        }

        const px = dist(e, f) <= dist(e, h) ? f : h;
        const nRow = scaleBaseN + rotDeg * MAX_SCALE_SQ;

        if (!doLineBlend) {
          applyScalerBlend(scale, 'corner', dst, targetIndex, dw, nRow, src, px);
          continue;
        }

        const fg = dist(f, g);
        const hc = dist(h, c);
        const haveShallow =
          Math.round(opts.steepDirectionThreshold * fg) <= hc &&
          !pixelsEqual(src, e, g) &&
          !pixelsEqual(src, d, g);
        const haveSteep =
          Math.round(opts.steepDirectionThreshold * hc) <= fg &&
          !pixelsEqual(src, e, c) &&
          !pixelsEqual(src, b, c);

        if (haveShallow) {
          applyScalerBlend(
            scale,
            haveSteep ? 'steepAndShallow' : 'shallow',
            dst,
            targetIndex,
            dw,
            nRow,
            src,
            px
          );
        } else {
          applyScalerBlend(
            scale,
            haveSteep ? 'steep' : 'diagonal',
            dst,
            targetIndex,
            dw,
            nRow,
            src,
            px
          );
        }
      }
    }
  }

  return { width: dw, height: dh, data: dst };
}
