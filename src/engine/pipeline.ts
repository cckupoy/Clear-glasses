import {
  applyFilters,
  buffer16ToImageData,
  deposterize,
  imageDataToBuffer16,
  premultiplyAlpha,
  unpremultiplyAlpha,
} from './color';
import { scaleEPX } from './epx';
import { scaleSuperXBR } from './superxbr';
import { scaleXBREPX } from './xbrepx';
import { scaleXBRZ } from './xbrz';
import type { ClearGlassesConfig, PixelBuffer16, ResampleResult } from './types';

function scaleNearest(source: PixelBuffer16, scale: number): PixelBuffer16 {
  const { width: sw, height: sh, data: src } = source;
  const dw = sw * scale;
  const dh = sh * scale;
  const dst = new Uint16Array(dw * dh * 4);

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const sIdx = (y * sw + x) * 4;
      const r = src[sIdx];
      const g = src[sIdx + 1];
      const b = src[sIdx + 2];
      const a = src[sIdx + 3];
      for (let by = 0; by < scale; by++) {
        const rowOff = (y * scale + by) * dw;
        for (let bx = 0; bx < scale; bx++) {
          const dIdx = (rowOff + x * scale + bx) * 4;
          dst[dIdx] = r;
          dst[dIdx + 1] = g;
          dst[dIdx + 2] = b;
          dst[dIdx + 3] = a;
        }
      }
    }
  }
  return { width: dw, height: dh, data: dst };
}

function hasTransparency(buf: Uint16Array): boolean {
  for (let i = 3; i < buf.length; i += 4) {
    if (buf[i] < 65535) return true;
  }
  return false;
}

export function runResamplePipeline(
  sourceImageData: ImageData,
  config: ClearGlassesConfig
): ResampleResult {
  const start = performance.now();

  if (!config.enabled) {
    return {
      width: sourceImageData.width,
      height: sourceImageData.height,
      imageData: sourceImageData,
      elapsedMs: performance.now() - start,
    };
  }

  const useLinear = !config.assumeGammaCorrected;
  let buffer = imageDataToBuffer16(sourceImageData, useLinear);
  const alpha = hasTransparency(buffer.data);

  if (config.premultiplyAlpha && alpha) {
    premultiplyAlpha(buffer);
  }

  if (config.deposterize.enabled) {
    buffer = deposterize(
      buffer,
      config.deposterize.passes,
      config.deposterize.threshold,
      config.wrappedX,
      config.wrappedY,
      config.useRedmean
    );
  }

  let output: PixelBuffer16;
  switch (config.scaler) {
    case 'xBRZ':
      output = scaleXBRZ(buffer, config.scale, {
        wrappedX: config.wrappedX,
        wrappedY: config.wrappedY,
        hasAlpha: alpha,
        gammaCorrected: config.assumeGammaCorrected,
        luminanceWeight: config.common.luminanceWeight,
        equalColorTolerance: config.common.equalColorTolerance,
        dominantDirectionThreshold: config.xbrz.dominantDirectionThreshold,
        steepDirectionThreshold: config.xbrz.steepDirectionThreshold,
        centerDirectionBias: config.xbrz.centerDirectionBias,
        useRedmean: config.useRedmean,
      });
      break;
    case 'EPX':
      output = scaleEPX(buffer, config.scale, {
        wrappedX: config.wrappedX,
        wrappedY: config.wrappedY,
        hasAlpha: alpha,
        gammaCorrected: config.assumeGammaCorrected,
        luminanceWeight: config.common.luminanceWeight,
        equalColorTolerance: config.common.equalColorTolerance,
        useRedmean: config.useRedmean,
        smoothCompare: config.epx.smoothCompare,
      });
      break;
    case 'xBREPX':
      output = scaleXBREPX(buffer, config.scale, {
        wrappedX: config.wrappedX,
        wrappedY: config.wrappedY,
        hasAlpha: alpha,
        gammaCorrected: config.assumeGammaCorrected,
        luminanceWeight: config.common.luminanceWeight,
        equalColorTolerance: config.common.equalColorTolerance,
        dominantDirectionThreshold: config.xbrz.dominantDirectionThreshold,
        steepDirectionThreshold: config.xbrz.steepDirectionThreshold,
        centerDirectionBias: config.xbrz.centerDirectionBias,
        useRedmean: config.useRedmean,
        smoothCompare: config.epx.smoothCompare,
      });
      break;
    case 'SuperXBR':
      output = scaleSuperXBR(buffer, config.scale, {
        wrappedX: config.wrappedX,
        wrappedY: config.wrappedY,
        edgeStrength: config.superxbr.edgeStrength,
        weight: config.superxbr.weight,
        antiRinging: config.superxbr.antiRinging,
      });
      break;
    case 'Nearest':
    default:
      output = scaleNearest(buffer, config.scale);
      break;
  }

  if (config.premultiplyAlpha && alpha) {
    unpremultiplyAlpha(output);
  }

  if (config.filters.enabled) {
    applyFilters(
      output,
      config.filters.saturation,
      config.filters.brightness,
      config.filters.temperature
    );
  }

  return {
    width: output.width,
    height: output.height,
    imageData: buffer16ToImageData(output, useLinear),
    elapsedMs: performance.now() - start,
  };
}
