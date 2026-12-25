export type ScalerType = 'xBRZ' | 'EPX' | 'xBREPX' | 'SuperXBR' | 'Nearest';

export interface ClearGlassesConfig {
  enabled: boolean;
  scaler: ScalerType;
  scale: number;
  setLinear: boolean;
  assumeGammaCorrected: boolean;
  premultiplyAlpha: boolean;
  useRedmean: boolean;
  wrappedX: boolean;
  wrappedY: boolean;
  common: {
    equalColorTolerance: number; // [0, 255]
    luminanceWeight: number; // [0, 10]
  };
  xbrz: {
    dominantDirectionThreshold: number; // [0, 10]
    steepDirectionThreshold: number; // [0, 10]
    centerDirectionBias: number; // [0, 10]
  };
  epx: {
    smoothCompare: boolean;
  };
  superxbr: {
    edgeStrength: number; // [0.1, 10]
    weight: number; // [0.0, 4.0]
    antiRinging: number; // [0.0, 1.0]
  };
  deposterize: {
    enabled: boolean;
    passes: number; // [1, 4]
    threshold: number; // [1, 255]
  };
  filters: {
    enabled: boolean;
    saturation: number; // [-100, 100]
    brightness: number; // [-99, 100]
    temperature: number; // [-100, 100]
  };
}

/**
 * Defaults ported directly from SpriteMaster/Configuration/Config.cs
 * (Clear Glasses v0.2.5).
 */
export const DEFAULT_CONFIG: ClearGlassesConfig = {
  enabled: true,
  scaler: 'xBRZ',
  scale: 4,
  setLinear: true,
  assumeGammaCorrected: true,
  premultiplyAlpha: true,
  useRedmean: false,
  wrappedX: false,
  wrappedY: false,
  common: {
    equalColorTolerance: 20,
    luminanceWeight: 1.0,
  },
  xbrz: {
    dominantDirectionThreshold: 4.4,
    steepDirectionThreshold: 2.2,
    centerDirectionBias: 3.0,
  },
  epx: {
    smoothCompare: true,
  },
  superxbr: {
    edgeStrength: 2.0,
    weight: 1.0,
    antiRinging: 1.0,
  },
  deposterize: {
    enabled: false,
    passes: 2,
    threshold: 32,
  },
  filters: {
    enabled: true,
    saturation: -20,
    brightness: 0,
    temperature: 0,
  },
};

export interface PixelBuffer16 {
  width: number;
  height: number;
  /** Interleaved R, G, B, A uint16 values [0..65535] */
  data: Uint16Array;
}

export interface ResampleResult {
  width: number;
  height: number;
  imageData: ImageData;
  elapsedMs: number;
}

export const SCALER_SCALES: Record<ScalerType, readonly number[]> = {
  xBRZ: [2, 3, 4, 5, 6],
  EPX: [2, 3, 4, 6],
  xBREPX: [2, 3, 4, 6],
  SuperXBR: [2, 4],
  Nearest: [2, 3, 4, 5, 6],
};

/**
 * Export configuration in Clear Glasses' SMAPI config.json structure.
 */
export function toClearGlassesJson(config: ClearGlassesConfig) {
  return {
    Enabled: config.enabled,
    DrawState: {
      SetLinear: config.setLinear,
    },
    Resample: {
      Enabled: config.enabled,
      Scaler: config.scaler === 'Nearest' ? 'xBRZ' : config.scaler,
      AssumeGammaCorrected: config.assumeGammaCorrected,
      PremultiplyAlpha: config.premultiplyAlpha,
      UseRedmean: config.useRedmean,
      EnableWrappedAddressing: config.wrappedX || config.wrappedY,
      MaxScale: config.scale,
      Common: {
        EqualColorTolerance: config.common.equalColorTolerance,
        LuminanceWeight: config.common.luminanceWeight,
      },
      xBRZ: {
        DominantDirectionThreshold: config.xbrz.dominantDirectionThreshold,
        SteepDirectionThreshold: config.xbrz.steepDirectionThreshold,
        CenterDirectionBias: config.xbrz.centerDirectionBias,
      },
      Filters: {
        Enabled: config.filters.enabled,
        Saturation: config.filters.saturation,
        Brightness: config.filters.brightness,
        Temperature: config.filters.temperature,
      },
    },
  };
}
