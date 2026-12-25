import { clampCoord, colorDistance, getLuminanceWeights, pixelsEqual } from './color';
import type { PixelBuffer16 } from './types';

export interface EpxOptions {
  wrappedX: boolean;
  wrappedY: boolean;
  hasAlpha: boolean;
  gammaCorrected: boolean;
  luminanceWeight: number;
  equalColorTolerance: number;
  useRedmean: boolean;
  smoothCompare: boolean;
}

function copyPx(dst: Uint16Array, dstIdx: number, src: Uint16Array, srcIdx: number): void {
  dst[dstIdx] = src[srcIdx];
  dst[dstIdx + 1] = src[srcIdx + 1];
  dst[dstIdx + 2] = src[srcIdx + 2];
  dst[dstIdx + 3] = src[srcIdx + 3];
}

/**
 * Port of SpriteMaster/Resample/Scalers/EPX/Scaler.cs
 * Supports 2x, 3x, 4x (2x -> 2x), and 6x (3x -> 2x).
 */
export function scaleEPX(source: PixelBuffer16, scale: number, opts: EpxOptions): PixelBuffer16 {
  const { lumWeight, chrWeight } = getLuminanceWeights(opts.luminanceWeight);
  const tolerance16 = opts.equalColorTolerance << 8;
  const linear = !opts.gammaCorrected;

  const eq = (buf: Uint16Array, idx1: number, idx2: number): boolean => {
    if (!opts.smoothCompare) return pixelsEqual(buf, idx1, idx2);
    return (
      colorDistance(buf, idx1, idx2, opts.useRedmean, linear, opts.hasAlpha, lumWeight, chrWeight) <
      tolerance16
    );
  };

  const scale2 = (src: PixelBuffer16): PixelBuffer16 => {
    const { width: sw, height: sh, data: s } = src;
    const dw = sw * 2;
    const dh = sh * 2;
    const d = new Uint16Array(dw * dh * 4);

    for (let y = 0; y < sh; y++) {
      const ym = clampCoord(y - 1, sh, opts.wrappedY) * sw;
      const y0 = y * sw;
      const yp = clampCoord(y + 1, sh, opts.wrappedY) * sw;
      const outRow0 = y * 2 * dw;
      const outRow1 = (y * 2 + 1) * dw;

      for (let x = 0; x < sw; x++) {
        const xm = clampCoord(x - 1, sw, opts.wrappedX);
        const xp = clampCoord(x + 1, sw, opts.wrappedX);

        const a = (ym + x) * 4;
        const c = (y0 + xm) * 4;
        const p = (y0 + x) * 4;
        const b = (y0 + xp) * 4;
        const dn = (yp + x) * 4;

        let o1 = p;
        let o2 = p;
        let o3 = p;
        let o4 = p;

        const ac = eq(s, a, c);
        const cd = eq(s, c, dn);
        const ab = eq(s, a, b);
        const bd = eq(s, b, dn);

        if (ac && !cd && !ab) o1 = a;
        if (ab && !ac && !bd) o2 = b;
        if (cd && !bd && !ac) o3 = c;
        if (bd && !ab && !cd) o4 = dn;

        const ox = x * 2;
        copyPx(d, (outRow0 + ox) * 4, s, o1);
        copyPx(d, (outRow0 + ox + 1) * 4, s, o2);
        copyPx(d, (outRow1 + ox) * 4, s, o3);
        copyPx(d, (outRow1 + ox + 1) * 4, s, o4);
      }
    }
    return { width: dw, height: dh, data: d };
  };

  const scale3 = (src: PixelBuffer16): PixelBuffer16 => {
    const { width: sw, height: sh, data: s } = src;
    const dw = sw * 3;
    const dh = sh * 3;
    const d = new Uint16Array(dw * dh * 4);

    for (let y = 0; y < sh; y++) {
      const ym = clampCoord(y - 1, sh, opts.wrappedY) * sw;
      const y0 = y * sw;
      const yp = clampCoord(y + 1, sh, opts.wrappedY) * sw;
      const outRow0 = y * 3 * dw;
      const outRow1 = (y * 3 + 1) * dw;
      const outRow2 = (y * 3 + 2) * dw;

      for (let x = 0; x < sw; x++) {
        const xm = clampCoord(x - 1, sw, opts.wrappedX);
        const xp = clampCoord(x + 1, sw, opts.wrappedX);

        const a = (ym + xm) * 4;
        const b = (ym + x) * 4;
        const c = (ym + xp) * 4;
        const dl = (y0 + xm) * 4;
        const e = (y0 + x) * 4;
        const f = (y0 + xp) * 4;
        const g = (yp + xm) * 4;
        const h = (yp + x) * 4;
        const i = (yp + xp) * 4;

        let o1 = e;
        let o2 = e;
        let o3 = e;
        let o4 = e;
        const o5 = e;
        let o6 = e;
        let o7 = e;
        let o8 = e;
        let o9 = e;

        const bd = eq(s, b, dl);
        const dhEq = eq(s, dl, h);
        const bf = eq(s, b, f);
        const fh = eq(s, f, h);
        const ce = eq(s, c, e);
        const ae = eq(s, a, e);
        const eg = eq(s, e, g);
        const ei = eq(s, e, i);

        if (bd && !dhEq && !bf) o1 = dl;
        if ((bd && !dhEq && !bf && !ce) || (bf && !bd && !fh && !ae)) o2 = b;
        if (bf && !bd && !fh) o3 = f;
        if ((dhEq && !fh && !bd && !ae) || (bd && !dhEq && !bf && !eg)) o4 = dl;
        if ((bf && !bd && !fh && !ei) || (fh && !bf && !dhEq && !ce)) o6 = f;
        if (dhEq && !fh && !bd) o7 = dl;
        if ((fh && !bf && !dhEq && !eg) || (dhEq && !fh && !bd && !ei)) o8 = h;
        if (fh && !bf && !dhEq) o9 = f;

        const ox = x * 3;
        copyPx(d, (outRow0 + ox) * 4, s, o1);
        copyPx(d, (outRow0 + ox + 1) * 4, s, o2);
        copyPx(d, (outRow0 + ox + 2) * 4, s, o3);

        copyPx(d, (outRow1 + ox) * 4, s, o4);
        copyPx(d, (outRow1 + ox + 1) * 4, s, o5);
        copyPx(d, (outRow1 + ox + 2) * 4, s, o6);

        copyPx(d, (outRow2 + ox) * 4, s, o7);
        copyPx(d, (outRow2 + ox + 1) * 4, s, o8);
        copyPx(d, (outRow2 + ox + 2) * 4, s, o9);
      }
    }
    return { width: dw, height: dh, data: d };
  };

  if (scale === 2) return scale2(source);
  if (scale === 3) return scale3(source);
  if (scale === 4) return scale2(scale2(source));
  if (scale === 6) return scale2(scale3(source));
  return scale2(source);
}
