export type ScalerType = 'xBRZ' | 'EPX' | 'xBREPX' | 'SuperXBR' | 'Nearest';
export type PlatformTarget = 'Android' | 'PC';
export type PerformanceProfile = 'Auto' | 'Lite' | 'Performance' | 'Balanced' | 'Quality' | 'Custom';

export interface ClearGlassesConfig {
  enabled: boolean;
  platform: PlatformTarget;
  performanceProfile: PerformanceProfile;
  maxWorkerThreads: number; // 0 = Auto
  debugMode: boolean;
  diskCache: {
    enabled: boolean;
    maxSizeMiB: number;
  };
  scaler: ScalerType;
  scale: number;
  overScale: number;
  forceOverScaling: boolean;
  useColorEnhancement: boolean;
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
 * Defaults ported directly from CrystalGlass v2.1.0 (SpriteMaster/Configuration/Config.cs).
 */
export const DEFAULT_CONFIG: ClearGlassesConfig = {
  enabled: true,
  platform: 'Android',
  performanceProfile: 'Auto',
  maxWorkerThreads: 0,
  debugMode: false,
  diskCache: {
    enabled: true,
    maxSizeMiB: 256,
  },
  scaler: 'xBRZ',
  scale: 3,
  overScale: 0.0,
  forceOverScaling: false,
  useColorEnhancement: false,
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

export function resolveEffectiveProfile(
  profile: PerformanceProfile,
  platform: PlatformTarget
): Exclude<PerformanceProfile, 'Auto'> {
  if (profile === 'Auto') {
    return platform === 'Android' ? 'Performance' : 'Quality';
  }
  return profile;
}

export function applyPerformanceProfile(
  config: ClearGlassesConfig,
  profile: PerformanceProfile,
  platform: PlatformTarget = config.platform
): ClearGlassesConfig {
  const effective = resolveEffectiveProfile(profile, platform);
  const diskCacheMaxMiB = platform === 'Android' ? 256 : 1024;
  const base: ClearGlassesConfig = {
    ...config,
    platform,
    performanceProfile: profile,
    diskCache: {
      ...config.diskCache,
      maxSizeMiB: diskCacheMaxMiB,
    },
  };

  if (effective === 'Custom') {
    return base;
  }

  const allowed = SCALER_SCALES[base.scaler];
  const clampScale = (desired: number) =>
    allowed.includes(desired) ? desired : allowed[allowed.length - 1];

  switch (effective) {
    case 'Lite':
      return {
        ...base,
        scaler: 'EPX',
        scale: 2,
        overScale: 0.0,
        forceOverScaling: false,
        useColorEnhancement: false,
        filters: {
          ...base.filters,
          enabled: false,
        },
      };
    case 'Performance':
      return {
        ...base,
        scaler: base.scaler === 'Nearest' ? 'xBRZ' : base.scaler,
        scale: clampScale(3),
        overScale: 0.0,
        forceOverScaling: false,
        useColorEnhancement: false,
      };
    case 'Balanced':
      return {
        ...base,
        scale: clampScale(4),
        overScale: 0.0,
        forceOverScaling: false,
        useColorEnhancement: true,
      };
    case 'Quality':
      return {
        ...base,
        scale: clampScale(6),
        overScale: 0.5,
        forceOverScaling: true,
        useColorEnhancement: true,
      };
  }
}

/**
 * Generate CrystalGlass v2.1.0 config.toml matching SpriteMaster/Configuration/Config.cs.
 */
export function toCrystalGlassToml(config: ClearGlassesConfig): string {
  const effective = resolveEffectiveProfile(config.performanceProfile, config.platform);
  const maxBytes = config.diskCache.maxSizeMiB * 1024 * 1024;
  const residentMax =
    effective === 'Lite'
      ? 32 * 1024 * 1024
      : effective === 'Performance' && config.platform === 'Android'
        ? 48 * 1024 * 1024
        : config.platform === 'Android'
          ? 64 * 1024 * 1024
          : 512 * 1024 * 1024;
  const suspendedMax =
    effective === 'Lite'
      ? 64 * 1024 * 1024
      : effective === 'Performance' && config.platform === 'Android'
        ? 96 * 1024 * 1024
        : config.platform === 'Android'
          ? 128 * 1024 * 1024
          : 1024 * 1024 * 1024;
  const scalerName = config.scaler === 'Nearest' ? 'xBRZ' : config.scaler;
  const compressMode =
    config.platform === 'Android' && (effective === 'Lite' || effective === 'Performance' || effective === 'Balanced')
      ? 'None'
      : 'Deflate';
  const enabledLargeText = effective === 'Balanced' || effective === 'Quality';
  const enabledSmallText = effective === 'Quality';

  return [
    '# CrystalGlass v2.1.0 by AetherWorks — SMAPI Configuration',
    `# Target platform profile: ${config.platform}`,
    `Enabled = ${config.enabled}`,
    '',
    '[Performance]',
    `Profile = "${config.performanceProfile}"`,
    `MaxWorkerThreads = ${config.maxWorkerThreads}`,
    '',
    '[Diagnostics]',
    '# Toggle ON to emit 15s health snapshots (frame time, stalls, cache hit rate, RAM/VRAM, errors)',
    `Enabled = ${config.debugMode}`,
    '',
    '[DrawState]',
    `SetLinear = ${config.setLinear}`,
    '',
    '[FileCache]',
    `Enabled = ${config.diskCache.enabled}`,
    `MaxSize = ${maxBytes}`,
    `Compress = "${compressMode}"`,
    '',
    '[ResidentCache]',
    `MaxSize = ${residentMax}`,
    '',
    '[SuspendedCache]',
    `MaxCacheSize = ${suspendedMax}`,
    '',
    '[Resample]',
    `Enabled = ${config.enabled}`,
    `EnabledLargeText = ${enabledLargeText}`,
    `EnabledSmallText = ${enabledSmallText}`,
    `Scaler = "${scalerName}"`,
    `MaxScale = ${config.scale}`,
    `OverScale = ${config.overScale.toFixed(1)}`,
    `ForceOverScaling = ${config.forceOverScaling}`,
    `UseColorEnhancement = ${config.useColorEnhancement}`,
    `AssumeGammaCorrected = ${config.assumeGammaCorrected}`,
    `PremultiplyAlpha = ${config.premultiplyAlpha}`,
    `UseRedmean = ${config.useRedmean}`,
    `EnableWrappedAddressing = ${config.wrappedX || config.wrappedY}`,
    '',
    '[Resample.Common]',
    `EqualColorTolerance = ${config.common.equalColorTolerance}`,
    `LuminanceWeight = ${config.common.luminanceWeight.toFixed(1)}`,
    '',
    '[Resample.xBRZ]',
    `DominantDirectionThreshold = ${config.xbrz.dominantDirectionThreshold.toFixed(1)}`,
    `SteepDirectionThreshold = ${config.xbrz.steepDirectionThreshold.toFixed(1)}`,
    `CenterDirectionBias = ${config.xbrz.centerDirectionBias.toFixed(1)}`,
    '',
    '[Resample.Filters]',
    `Enabled = ${config.filters.enabled}`,
    `Saturation = ${config.filters.saturation}`,
    `Brightness = ${config.filters.brightness}`,
    `Temperature = ${config.filters.temperature}`,
    '',
  ].join('\n');
}
