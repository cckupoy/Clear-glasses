import { scaleEPX } from './epx';
import { scaleXBRZ } from './xbrz';
import type { PixelBuffer16 } from './types';

export interface XbrepxOptions {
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
  smoothCompare: boolean;
}

/**
 * Port of SpriteMaster/Resample/Scalers/xBREPX/Scaler.cs
 * Averages xBRZ and EPX outputs with min alpha and alpha premultiplication
 * for semi-transparent edge pixels.
 */
export function scaleXBREPX(
  source: PixelBuffer16,
  scale: number,
  opts: XbrepxOptions
): PixelBuffer16 {
  const xbrzOut = scaleXBRZ(source, scale, {
    wrappedX: opts.wrappedX,
    wrappedY: opts.wrappedY,
    hasAlpha: opts.hasAlpha,
    gammaCorrected: opts.gammaCorrected,
    luminanceWeight: opts.luminanceWeight,
    equalColorTolerance: opts.equalColorTolerance,
    dominantDirectionThreshold: opts.dominantDirectionThreshold,
    steepDirectionThreshold: opts.steepDirectionThreshold,
    centerDirectionBias: opts.centerDirectionBias,
    useRedmean: opts.useRedmean,
  });

  const epxOut = scaleEPX(source, scale, {
    wrappedX: opts.wrappedX,
    wrappedY: opts.wrappedY,
    hasAlpha: opts.hasAlpha,
    gammaCorrected: opts.gammaCorrected,
    luminanceWeight: opts.luminanceWeight,
    equalColorTolerance: opts.equalColorTolerance,
    useRedmean: opts.useRedmean,
    smoothCompare: opts.smoothCompare,
  });

  const dst = xbrzOut.data;
  const epx = epxOut.data;
  let maxAlpha = 0;

  for (let i = 0; i < dst.length; i += 4) {
    const a = Math.min(dst[i + 3], epx[i + 3]);
    dst[i] = (dst[i] + epx[i]) >> 1;
    dst[i + 1] = (dst[i + 1] + epx[i + 1]) >> 1;
    dst[i + 2] = (dst[i + 2] + epx[i + 2]) >> 1;
    dst[i + 3] = a;
    if (a > maxAlpha) maxAlpha = a;
  }

  for (let i = 0; i < dst.length; i += 4) {
    const a = dst[i + 3];
    if (a >= maxAlpha) continue;
    const f = a / 65535.0;
    dst[i] = Math.round(dst[i] * f);
    dst[i + 1] = Math.round(dst[i + 1] * f);
    dst[i + 2] = Math.round(dst[i + 2] * f);
  }

  return xbrzOut;
}
