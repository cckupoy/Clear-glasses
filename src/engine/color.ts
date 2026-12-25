import type { PixelBuffer16 } from './types';

// Exact sRGB_Precise coefficients from SpriteMaster/Colors/ColorSpace.cs
const LUMA_R = 0.212655;
const LUMA_G = 0.715158;
const LUMA_B = 1.0 - (LUMA_R + LUMA_G); // 0.072187
const SCALE_R = 0.5 / (1.0 - LUMA_R);
const SCALE_B = 0.5 / (1.0 - LUMA_B);

// Precomputed 16-bit sRGB linearization / delinearization tables
const LINEARIZE_16 = new Uint16Array(65536);
const DELINEARIZE_16 = new Uint16Array(65536);

for (let i = 0; i < 65536; i++) {
  const s = i / 65535.0;
  const lin = s <= 0.0404482362771082 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  LINEARIZE_16[i] = Math.min(65535, Math.max(0, Math.round(lin * 65535.0)));

  const delin = s <= 0.00313066844250063 ? s * 12.92 : 1.055 * Math.pow(s, 1.0 / 2.4) - 0.055;
  DELINEARIZE_16[i] = Math.min(65535, Math.max(0, Math.round(delin * 65535.0)));
}

export function linearize16(v: number): number {
  return LINEARIZE_16[v];
}

export function delinearize16(v: number): number {
  return DELINEARIZE_16[v];
}

export function color8To16(v: number): number {
  return (v << 8) | v;
}

export function color16To8(v: number): number {
  return Math.min(255, Math.max(0, Math.floor((v + 128) / 257)));
}

export function clamp16(v: number): number {
  if (v < 0) return 0;
  if (v > 65535) return 65535;
  return v | 0;
}

export function clampCoord(v: number, size: number, wrapped: boolean): number {
  if (wrapped) {
    const r = v % size;
    return r < 0 ? r + size : r;
  }
  if (v < 0) return 0;
  if (v >= size) return size - 1;
  return v;
}

export function imageDataToBuffer16(imageData: ImageData, linearize: boolean): PixelBuffer16 {
  const { width, height, data } = imageData;
  const out = new Uint16Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const r = color8To16(data[i]);
    const g = color8To16(data[i + 1]);
    const b = color8To16(data[i + 2]);
    const a = color8To16(data[i + 3]);
    out[i] = linearize ? LINEARIZE_16[r] : r;
    out[i + 1] = linearize ? LINEARIZE_16[g] : g;
    out[i + 2] = linearize ? LINEARIZE_16[b] : b;
    out[i + 3] = a;
  }
  return { width, height, data: out };
}

export function buffer16ToImageData(buffer: PixelBuffer16, delinearize: boolean): ImageData {
  const { width, height, data } = buffer;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const r = delinearize ? DELINEARIZE_16[data[i]] : data[i];
    const g = delinearize ? DELINEARIZE_16[data[i + 1]] : data[i + 1];
    const b = delinearize ? DELINEARIZE_16[data[i + 2]] : data[i + 2];
    const a = data[i + 3];
    out[i] = color16To8(r);
    out[i + 1] = color16To8(g);
    out[i + 2] = color16To8(b);
    out[i + 3] = color16To8(a);
  }
  return new ImageData(out, width, height);
}

/**
 * Compute LuminanceWeight & ChrominanceWeight matching
 * SpriteMaster/Resample/Scalers/LuminanceConfig.cs
 */
export function getLuminanceWeights(luminanceWeight: number): {
  lumWeight: number;
  chrWeight: number;
} {
  const adjusted = luminanceWeight / (luminanceWeight + 1.0);
  return {
    lumWeight: adjusted * 2.0,
    chrWeight: (1.0 - adjusted) * 2.0,
  };
}

/**
 * Perceptual color distance matching SpriteMaster/Colors/ColorHelpers.cs
 * Operates directly on pixel buffer indices (multiple of 4).
 */
export function colorDistance(
  buf: Uint16Array,
  idx1: number,
  idx2: number,
  useRedmean: boolean,
  linear: boolean,
  hasAlpha: boolean,
  lumWeight: number,
  chrWeight: number
): number {
  let r1 = buf[idx1];
  let g1 = buf[idx1 + 1];
  let b1 = buf[idx1 + 2];
  const a1 = buf[idx1 + 3];

  let r2 = buf[idx2];
  let g2 = buf[idx2 + 1];
  let b2 = buf[idx2 + 2];
  const a2 = buf[idx2 + 3];

  if (r1 === r2 && g1 === g2 && b1 === b2 && a1 === a2) {
    return 0;
  }

  if (useRedmean) {
    let alphaScalar = 65535;
    if (hasAlpha) {
      alphaScalar = a1 < a2 ? a1 : a2;
      if (alphaScalar === 0) {
        return Math.abs(a2 - a1);
      }
    }
    let dist = 0;
    if (r1 !== r2 || g1 !== g2 || b1 !== b2) {
      if (linear) {
        r1 = DELINEARIZE_16[r1];
        g1 = DELINEARIZE_16[g1];
        b1 = DELINEARIZE_16[b1];
        r2 = DELINEARIZE_16[r2];
        g2 = DELINEARIZE_16[g2];
        b2 = DELINEARIZE_16[b2];
      }
      const redMean = (r1 + r2) * 0.5;
      const rDiff = r2 - r1;
      const gDiff = g2 - g1;
      const bDiff = b2 - b1;
      const rWeight = 2.0 + redMean / 65536.0;
      const bWeight = 2.0 + (65535.0 - redMean) / 65536.0;
      const sum = Math.sqrt(rWeight * rDiff * rDiff + 4.0 * gDiff * gDiff + bWeight * bDiff * bDiff);
      dist = Math.min(65535, Math.max(0, Math.round(sum)));
    }
    if (alphaScalar === 65535) {
      return dist;
    }
    return Math.min(65535, Math.round((alphaScalar * dist) / 65535.0) + Math.abs(a2 - a1));
  }

  // YccDifference matching ColorHelpers.cs
  if (linear) {
    r1 = DELINEARIZE_16[r1];
    g1 = DELINEARIZE_16[g1];
    b1 = DELINEARIZE_16[b1];
    r2 = DELINEARIZE_16[r2];
    g2 = DELINEARIZE_16[g2];
    b2 = DELINEARIZE_16[b2];
  }

  let dist = 0.0;
  if (r1 !== r2 || g1 !== g2 || b1 !== b2) {
    const rDiff = Math.abs(r1 - r2);
    const gDiff = Math.abs(g1 - g2);
    const bDiff = Math.abs(b1 - b2);
    const y = LUMA_R * rDiff + LUMA_G * gDiff + LUMA_B * bDiff;
    const cb = SCALE_B * (bDiff - y);
    const cr = SCALE_R * (rDiff - y);
    const lum = lumWeight * y;
    dist = Math.sqrt(lum * lum + chrWeight * (cb * cb + cr * cr));
  }

  if (hasAlpha) {
    const minA = a1 < a2 ? a1 : a2;
    dist = (minA / 65535.0) * dist + Math.abs(a2 - a1);
  }

  return Math.min(65535, Math.max(0, Math.round(dist)));
}

export function pixelsEqual(buf: Uint16Array, idx1: number, idx2: number): boolean {
  return (
    buf[idx1] === buf[idx2] &&
    buf[idx1 + 1] === buf[idx2 + 1] &&
    buf[idx1 + 2] === buf[idx2 + 2] &&
    buf[idx1 + 3] === buf[idx2 + 3]
  );
}

/**
 * Port of Color16.Saturate, Color16.Brighten, and Color16.AdjustTemperature
 * from SpriteMaster/Types/Color16.cs & Resampler.cs
 */
export function applyFilters(
  buffer: PixelBuffer16,
  saturation: number,
  brightness: number,
  temperature: number
): void {
  const s = 1.0 + saturation / 100.0;
  const b = brightness / 100.0;
  const t = Math.trunc(temperature);
  const data = buffer.data;

  // W3C feColorMatrix coefficients used in Color16.Saturate
  const m00 = 0.2126 + 0.7874 * s;
  const m01 = 0.7152 - 0.7152 * s;
  const m02 = 0.0722 - 0.0722 * s;

  const m10 = 0.2126 - 0.2126 * s;
  const m11 = 0.7152 + 0.2848 * s;
  const m12 = 0.0722 - 0.0722 * s;

  const m20 = 0.2126 - 0.2126 * s;
  const m21 = 0.7152 - 0.7152 * s;
  const m22 = 0.0722 + 0.9278 * s;

  for (let i = 0; i < data.length; i += 4) {
    let r = data[i] / 65535.0;
    let g = data[i + 1] / 65535.0;
    let bl = data[i + 2] / 65535.0;

    // Saturate
    const sr = Math.min(1.0, Math.max(0.0, m00 * r + m01 * g + m02 * bl));
    const sg = Math.min(1.0, Math.max(0.0, m10 * r + m11 * g + m12 * bl));
    const sb = Math.min(1.0, Math.max(0.0, m20 * r + m21 * g + m22 * bl));

    let r16 = Math.round(sr * 65535.0);
    let g16 = Math.round(sg * 65535.0);
    let b16 = Math.round(sb * 65535.0);

    // Brighten
    if (b >= 0) {
      r16 = clamp16(r16 + Math.round(b * r16));
      g16 = clamp16(g16 + Math.round(b * g16));
      b16 = clamp16(b16 + Math.round(b * b16));
    } else {
      const nb = -b;
      r16 = clamp16(r16 - Math.round(nb * r16));
      g16 = clamp16(g16 - Math.round(nb * g16));
      b16 = clamp16(b16 - Math.round(nb * b16));
    }

    // AdjustTemperature
    if (t > 0) {
      r16 = clamp16(r16 + Math.trunc((r16 * t) / 100));
    } else if (t < 0) {
      b16 = clamp16(b16 + Math.trunc((-b16 * t) / 100));
    }

    data[i] = r16;
    data[i + 1] = g16;
    data[i + 2] = b16;
  }
}

export function premultiplyAlpha(buffer: PixelBuffer16): void {
  const data = buffer.data;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 65535) continue;
    if (a === 0) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      continue;
    }
    const factor = a / 65535.0;
    data[i] = Math.round(data[i] * factor);
    data[i + 1] = Math.round(data[i + 1] * factor);
    data[i + 2] = Math.round(data[i + 2] * factor);
  }
}

export function unpremultiplyAlpha(buffer: PixelBuffer16): void {
  const data = buffer.data;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 65535 || a === 0) continue;
    const inv = 65535.0 / a;
    data[i] = clamp16(Math.round(data[i] * inv));
    data[i + 1] = clamp16(Math.round(data[i + 1] * inv));
    data[i + 2] = clamp16(Math.round(data[i + 2] * inv));
  }
}

/**
 * Port of SpriteMaster/Resample/Deposterize.cs (PPSSPP deposterize H+V passes)
 */
export function deposterize(
  source: PixelBuffer16,
  passes: number,
  threshold8: number,
  wrappedX: boolean,
  wrappedY: boolean,
  useRedmean: boolean
): PixelBuffer16 {
  const { width, height } = source;
  const threshold = threshold8 << 8;
  const len = source.data.length;
  let current = new Uint16Array(source.data);
  let mid = new Uint16Array(len);
  let out = new Uint16Array(len);

  const mergeInto = (
    src: Uint16Array,
    dst: Uint16Array,
    refIdx: number,
    lowIdx: number,
    highIdx: number
  ) => {
    const ra = src[refIdx + 3];
    if (ra !== src[lowIdx + 3] || ra !== src[highIdx + 3]) {
      dst[refIdx] = src[refIdx];
      dst[refIdx + 1] = src[refIdx + 1];
      dst[refIdx + 2] = src[refIdx + 2];
      dst[refIdx + 3] = ra;
      return;
    }

    const eqLH = pixelsEqual(src, lowIdx, highIdx);
    const eqLR = pixelsEqual(src, lowIdx, refIdx);
    const eqHR = pixelsEqual(src, highIdx, refIdx);

    let doMerge = false;
    if (!eqLH && (eqLR || eqHR)) {
      if (eqLR) {
        doMerge = colorDistance(src, highIdx, refIdx, useRedmean, true, true, 1.0, 1.0) <= threshold;
      } else {
        doMerge = colorDistance(src, lowIdx, refIdx, useRedmean, true, true, 1.0, 1.0) <= threshold;
      }
    }

    if (doMerge) {
      dst[refIdx] = (src[lowIdx] + src[highIdx]) >> 1;
      dst[refIdx + 1] = (src[lowIdx + 1] + src[highIdx + 1]) >> 1;
      dst[refIdx + 2] = (src[lowIdx + 2] + src[highIdx + 2]) >> 1;
      dst[refIdx + 3] = ra;
    } else {
      dst[refIdx] = src[refIdx];
      dst[refIdx + 1] = src[refIdx + 1];
      dst[refIdx + 2] = src[refIdx + 2];
      dst[refIdx + 3] = ra;
    }
  };

  for (let p = 0; p < passes; p++) {
    // Horizontal pass
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const refIdx = (row + x) * 4;
        const leftIdx = (row + clampCoord(x - 1, width, wrappedX)) * 4;
        const rightIdx = (row + clampCoord(x + 1, width, wrappedX)) * 4;
        mergeInto(current, mid, refIdx, leftIdx, rightIdx);
      }
    }
    // Vertical pass
    for (let y = 0; y < height; y++) {
      const row = y * width;
      const rowPrev = clampCoord(y - 1, height, wrappedY) * width;
      const rowNext = clampCoord(y + 1, height, wrappedY) * width;
      for (let x = 0; x < width; x++) {
        const refIdx = (row + x) * 4;
        const upIdx = (rowPrev + x) * 4;
        const downIdx = (rowNext + x) * 4;
        mergeInto(mid, out, refIdx, upIdx, downIdx);
      }
    }
    const tmp = current;
    current = out;
    out = tmp;
  }

  return { width, height, data: current };
}
