import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns2,
  Download,
  FileText,
  RotateCcw,
  SplitSquareHorizontal,
  Upload,
} from 'lucide-react';
import { CanvasPreview, type ViewMode } from './components/CanvasPreview';
import { ConfigView } from './components/ConfigView';
import { ControlSlider } from './components/ControlSlider';
import { LogAnalyzerView } from './components/LogAnalyzerView';
import { SAMPLE_DIAGNOSTIC_LOG } from './engine/diagnosticsParser';
import { runResamplePipeline } from './engine/pipeline';
import { SAMPLE_SPRITES } from './engine/samples';
import {
  applyPerformanceProfile,
  DEFAULT_CONFIG,
  resolveEffectiveProfile,
  SCALER_SCALES,
  toCrystalGlassToml,
  type ClearGlassesConfig,
  type PerformanceProfile,
  type PlatformTarget,
  type ScalerType,
} from './engine/types';

type ActiveTab = 'preview' | 'diagnostics' | 'config';

function loadImageToImageData(file: File): Promise<{ name: string; data: ImageData }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxEdge = 256;
        let w = img.naturalWidth;
        let h = img.naturalHeight;
        if (w > maxEdge || h > maxEdge) {
          const ratio = maxEdge / Math.max(w, h);
          w = Math.max(1, Math.round(w * ratio));
          h = Math.max(1, Math.round(h * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, 0, 0, w, h);
        resolve({ name: file.name, data: ctx.getImageData(0, 0, w, h) });
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load image file'));
    };
    img.src = url;
  });
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('preview');
  const [config, setConfig] = useState<ClearGlassesConfig>(DEFAULT_CONFIG);
  const [selectedSampleId, setSelectedSampleId] = useState<string>(SAMPLE_SPRITES[0].id);
  const [sourceName, setSourceName] = useState<string>(SAMPLE_SPRITES[0].label);
  const [sourceImage, setSourceImage] = useState<ImageData>(() =>
    SAMPLE_SPRITES[0].getImageData()
  );
  const [viewMode, setViewMode] = useState<ViewMode>('side-by-side');
  const [zoom, setZoom] = useState<number>(18);
  const [bgMode, setBgMode] = useState<'checker-dark' | 'checker-light' | 'solid'>('checker-dark');
  const [bgColor, setBgColor] = useState<string>('#243447');
  const [rawLog, setRawLog] = useState<string>('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  const result = useMemo(() => {
    return runResamplePipeline(sourceImage, config);
  }, [sourceImage, config]);

  useEffect(() => {
    const maxDim = Math.max(sourceImage.width, sourceImage.height);
    if (maxDim <= 16) setZoom(18);
    else if (maxDim <= 32) setZoom(10);
    else if (maxDim <= 64) setZoom(5);
    else setZoom(2.5);
  }, [sourceImage]);

  const handleSelectSample = (id: string) => {
    const found = SAMPLE_SPRITES.find((s) => s.id === id);
    if (!found) return;
    setSelectedSampleId(found.id);
    setSourceName(found.label);
    setSourceImage(found.getImageData());
  };

  const handleFile = async (file: File) => {
    if (file.name.endsWith('.txt') || file.name.endsWith('.log')) {
      try {
        const text = await file.text();
        setRawLog(text);
        setActiveTab('diagnostics');
        showNotice(`Loaded diagnostic log ${file.name}`);
      } catch {
        showNotice('Could not read that log file.');
      }
      return;
    }

    try {
      const loaded = await loadImageToImageData(file);
      setSelectedSampleId('');
      setSourceName(loaded.name);
      setSourceImage(loaded.data);
      setActiveTab('preview');
      showNotice(`Loaded ${loaded.name} (${loaded.data.width}×${loaded.data.height})`);
    } catch {
      showNotice('Could not read that image file.');
    }
  };

  const handlePlatformChange = (platform: PlatformTarget) => {
    setConfig((prev) => applyPerformanceProfile(prev, prev.performanceProfile, platform));
  };

  const handleProfileChange = (profile: PerformanceProfile) => {
    setConfig((prev) => applyPerformanceProfile(prev, profile, prev.platform));
  };

  const handleScalerChange = (scaler: ScalerType) => {
    const allowed = SCALER_SCALES[scaler];
    const nextScale = allowed.includes(config.scale) ? config.scale : allowed[0];
    setConfig((prev) => ({
      ...prev,
      scaler,
      scale: nextScale,
      performanceProfile: 'Custom',
    }));
  };

  const handleDownloadPng = () => {
    const canvas = document.createElement('canvas');
    canvas.width = result.width;
    canvas.height = result.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(result.imageData, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const base = sourceName.replace(/\.[^.]+$/, '').toLowerCase().replace(/\s+/g, '-');
      downloadBlob(blob, `crystalglass-${base}-${config.scaler.toLowerCase()}-${config.scale}x.png`);
      showNotice('Exported upscaled PNG');
    }, 'image/png');
  };

  const handleDownloadToml = () => {
    const payload = toCrystalGlassToml(config);
    const blob = new Blob([payload], { type: 'text/plain;charset=utf-8' });
    downloadBlob(blob, 'config.toml');
    showNotice('Downloaded CrystalGlass v2.1.0 config.toml');
  };

  const allowedScales = SCALER_SCALES[config.scaler];
  const effectiveProfile = resolveEffectiveProfile(config.performanceProfile, config.platform);

  return (
    <div
      className="flex min-h-screen flex-col bg-[#0b0e14] text-slate-100 lg:h-screen lg:overflow-hidden"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void handleFile(file);
      }}
    >
      {/* Top Bar — Strict 3-Zone Contract */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-800/90 bg-[#0e121b] px-3 sm:gap-8 sm:px-5">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('preview');
          }}
          className="text-sm font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 sm:text-base"
        >
          CrystalGlass
        </a>

        <nav aria-label="Workspace sections" className="flex items-center gap-3 text-xs sm:gap-6 sm:text-sm">
          {(
            [
              ['preview', 'Preview'],
              ['diagnostics', 'Log Analyzer'],
              ['config', 'Config'],
            ] as const
          ).map(([id, label]) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(id)}
                className={`relative py-4 font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active ? 'text-slate-100' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-teal-400" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          {activeTab === 'preview' && (
            <button
              type="button"
              onClick={handleDownloadPng}
              aria-label="Export PNG"
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-600 px-2.5 py-2 text-xs font-medium text-white transition hover:bg-teal-500 whitespace-nowrap shrink-0 sm:px-3.5"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Export PNG</span>
              <span className="sm:hidden">PNG</span>
            </button>
          )}
          {activeTab === 'diagnostics' && (
            <button
              type="button"
              onClick={() => {
                setRawLog(SAMPLE_DIAGNOSTIC_LOG);
                showNotice('Loaded sample Android diagnostic log');
              }}
              aria-label="Load Sample Log"
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-600 px-2.5 py-2 text-xs font-medium text-white transition hover:bg-teal-500 whitespace-nowrap shrink-0 sm:px-3.5"
            >
              <FileText className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Load Sample Log</span>
              <span className="sm:hidden">Sample</span>
            </button>
          )}
          {activeTab === 'config' && (
            <button
              type="button"
              onClick={handleDownloadToml}
              aria-label="Download config.toml"
              className="inline-flex items-center gap-1.5 rounded-md bg-teal-600 px-2.5 py-2 text-xs font-medium text-white transition hover:bg-teal-500 whitespace-nowrap shrink-0 sm:px-3.5"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Download config.toml</span>
              <span className="sm:hidden">TOML</span>
            </button>
          )}
        </div>
      </header>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleFile(file);
          e.currentTarget.value = '';
        }}
      />

      {/* Preview Workspace */}
      {activeTab === 'preview' && (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* Controls Sidebar (below canvas on mobile, left panel on desktop) */}
          <aside className="order-2 flex w-full shrink-0 flex-col gap-6 border-t border-slate-800/90 bg-[#0d111a] p-5 lg:order-1 lg:w-80 lg:overflow-y-auto lg:border-r lg:border-t-0">
            {/* Release Metadata */}
            <div className="space-y-1">
              <div className="text-xs font-medium text-slate-200">CrystalGlass v2.1.0</div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                <span>AetherWorks</span>
                <span aria-hidden="true">·</span>
                <span>Android &amp; PC</span>
                <span aria-hidden="true">·</span>
                <span>{effectiveProfile}</span>
              </div>
            </div>

            <hr className="border-slate-800/80" />

            {/* Platform & Performance Profile */}
            <section className="space-y-3.5">
              <h2 className="text-xs font-semibold text-slate-200">Performance Profile</h2>

              <div className="grid grid-cols-2 gap-1 rounded-md bg-[#131926] p-1">
                {(['Android', 'PC'] as PlatformTarget[]).map((plat) => (
                  <button
                    key={plat}
                    type="button"
                    onClick={() => handlePlatformChange(plat)}
                    className={`rounded py-1.5 text-xs font-medium transition whitespace-nowrap ${
                      config.platform === plat
                        ? 'bg-[#1f293b] text-slate-100'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {plat}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(['Auto', 'Lite', 'Performance', 'Balanced', 'Quality', 'Custom'] as PerformanceProfile[]).map(
                  (prof) => (
                    <button
                      key={prof}
                      type="button"
                      onClick={() => handleProfileChange(prof)}
                      className={`rounded border px-2 py-1.5 text-xs font-medium transition whitespace-nowrap ${
                        config.performanceProfile === prof
                          ? 'border-teal-500/80 bg-teal-500/15 text-teal-300'
                          : 'border-slate-800 bg-[#111622] text-slate-400 hover:border-slate-700 hover:text-slate-200'
                      }`}
                    >
                      {prof}
                    </button>
                  )
                )}
              </div>

              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>
                  Disk Cache (
                  {!config.diskCache.enabled
                    ? 'Off'
                    : config.platform === 'Android' && effectiveProfile !== 'Quality'
                      ? 'Raw Fast'
                      : 'Deflate'}
                  )
                </span>
                <span className="font-mono tabular-nums text-slate-300">
                  {config.diskCache.maxSizeMiB} MiB cap
                </span>
              </div>

              <label className="flex cursor-pointer items-center justify-between text-xs text-slate-300">
                <span>Debug Mode (Diagnostics)</span>
                <input
                  type="checkbox"
                  checked={config.debugMode}
                  onChange={(e) => setConfig((prev) => ({ ...prev, debugMode: e.target.checked }))}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-teal-500"
                />
              </label>
            </section>

            <hr className="border-slate-800/80" />

            {/* Core Resampling */}
            <section className="space-y-3.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-200">Resampling Engine</h2>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={config.enabled}
                    onChange={(e) => setConfig((prev) => ({ ...prev, enabled: e.target.checked }))}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-teal-500"
                  />
                  Enabled
                </label>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(['xBRZ', 'EPX', 'xBREPX', 'SuperXBR', 'Nearest'] as ScalerType[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => handleScalerChange(s)}
                    className={`rounded border px-2 py-1.5 text-xs font-medium transition whitespace-nowrap ${
                      config.scaler === s
                        ? 'border-teal-500/80 bg-teal-500/15 text-teal-300'
                        : 'border-slate-800 bg-[#111622] text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>

              <div>
                <div className="mb-1.5 text-xs text-slate-300">Scale Factor</div>
                <div className="flex gap-1.5">
                  {allowedScales.map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      onClick={() =>
                        setConfig((prev) => ({
                          ...prev,
                          scale: sc,
                          performanceProfile: 'Custom',
                        }))
                      }
                      className={`flex-1 rounded border py-1.5 font-mono text-xs tabular-nums transition ${
                        config.scale === sc
                          ? 'border-teal-500/80 bg-teal-500/15 text-teal-300'
                          : 'border-slate-800 bg-[#111622] text-slate-400 hover:border-slate-700 hover:text-slate-200'
                      }`}
                    >
                      {sc}×
                    </button>
                  ))}
                </div>
              </div>
            </section>

            <hr className="border-slate-800/80" />

            {/* Scaler Parameters */}
            {(config.scaler === 'xBRZ' || config.scaler === 'xBREPX' || config.scaler === 'EPX') && (
              <section className="space-y-3">
                <h2 className="text-xs font-semibold text-slate-200">
                  {config.scaler} Parameters
                </h2>
                <ControlSlider
                  label="Equal Color Tolerance"
                  value={config.common.equalColorTolerance}
                  min={0}
                  max={255}
                  step={1}
                  onChange={(v) =>
                    setConfig((prev) => ({
                      ...prev,
                      common: { ...prev.common, equalColorTolerance: v },
                    }))
                  }
                />
                <ControlSlider
                  label="Luminance Weight"
                  value={config.common.luminanceWeight}
                  min={0}
                  max={5}
                  step={0.1}
                  decimals={1}
                  onChange={(v) =>
                    setConfig((prev) => ({
                      ...prev,
                      common: { ...prev.common, luminanceWeight: v },
                    }))
                  }
                />

                {(config.scaler === 'xBRZ' || config.scaler === 'xBREPX') && (
                  <>
                    <ControlSlider
                      label="Dominant Direction"
                      value={config.xbrz.dominantDirectionThreshold}
                      min={1}
                      max={10}
                      step={0.1}
                      decimals={1}
                      onChange={(v) =>
                        setConfig((prev) => ({
                          ...prev,
                          xbrz: { ...prev.xbrz, dominantDirectionThreshold: v },
                        }))
                      }
                    />
                    <ControlSlider
                      label="Steep Direction"
                      value={config.xbrz.steepDirectionThreshold}
                      min={1}
                      max={10}
                      step={0.1}
                      decimals={1}
                      onChange={(v) =>
                        setConfig((prev) => ({
                          ...prev,
                          xbrz: { ...prev.xbrz, steepDirectionThreshold: v },
                        }))
                      }
                    />
                    <ControlSlider
                      label="Center Direction Bias"
                      value={config.xbrz.centerDirectionBias}
                      min={0}
                      max={10}
                      step={0.1}
                      decimals={1}
                      onChange={(v) =>
                        setConfig((prev) => ({
                          ...prev,
                          xbrz: { ...prev.xbrz, centerDirectionBias: v },
                        }))
                      }
                    />
                  </>
                )}

                {(config.scaler === 'EPX' || config.scaler === 'xBREPX') && (
                  <label className="flex cursor-pointer items-center justify-between text-xs text-slate-300">
                    <span>Smooth Compare</span>
                    <input
                      type="checkbox"
                      checked={config.epx.smoothCompare}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          epx: { ...prev.epx, smoothCompare: e.target.checked },
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-teal-500"
                    />
                  </label>
                )}
              </section>
            )}

            {config.scaler === 'SuperXBR' && (
              <section className="space-y-3">
                <h2 className="text-xs font-semibold text-slate-200">SuperXBR Parameters</h2>
                <ControlSlider
                  label="Edge Strength"
                  value={config.superxbr.edgeStrength}
                  min={0.1}
                  max={10}
                  step={0.1}
                  decimals={1}
                  onChange={(v) =>
                    setConfig((prev) => ({
                      ...prev,
                      superxbr: { ...prev.superxbr, edgeStrength: v },
                    }))
                  }
                />
                <ControlSlider
                  label="Filter Weight"
                  value={config.superxbr.weight}
                  min={0}
                  max={4}
                  step={0.1}
                  decimals={1}
                  onChange={(v) =>
                    setConfig((prev) => ({
                      ...prev,
                      superxbr: { ...prev.superxbr, weight: v },
                    }))
                  }
                />
                <ControlSlider
                  label="Anti-Ringing"
                  value={config.superxbr.antiRinging}
                  min={0}
                  max={1}
                  step={0.05}
                  decimals={2}
                  onChange={(v) =>
                    setConfig((prev) => ({
                      ...prev,
                      superxbr: { ...prev.superxbr, antiRinging: v },
                    }))
                  }
                />
              </section>
            )}

            <hr className="border-slate-800/80" />

            {/* Colour Filters */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-200">Colour Filters</h2>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={config.filters.enabled}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        filters: { ...prev.filters, enabled: e.target.checked },
                      }))
                    }
                    className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-teal-500"
                  />
                  Enabled
                </label>
              </div>
              <ControlSlider
                label="Saturation"
                value={config.filters.saturation}
                min={-100}
                max={100}
                disabled={!config.filters.enabled}
                onChange={(v) =>
                  setConfig((prev) => ({
                    ...prev,
                    filters: { ...prev.filters, saturation: v },
                  }))
                }
              />
              <ControlSlider
                label="Brightness"
                value={config.filters.brightness}
                min={-99}
                max={100}
                disabled={!config.filters.enabled}
                onChange={(v) =>
                  setConfig((prev) => ({
                    ...prev,
                    filters: { ...prev.filters, brightness: v },
                  }))
                }
              />
              <ControlSlider
                label="Temperature"
                value={config.filters.temperature}
                min={-100}
                max={100}
                disabled={!config.filters.enabled}
                onChange={(v) =>
                  setConfig((prev) => ({
                    ...prev,
                    filters: { ...prev.filters, temperature: v },
                  }))
                }
              />
            </section>

            <hr className="border-slate-800/80" />

            {/* Pipeline & Cache Options */}
            <section className="space-y-2.5">
              <h2 className="text-xs font-semibold text-slate-200">Pipeline Options</h2>
              {(
                [
                  ['setLinear', 'Linear Sampling'],
                  ['assumeGammaCorrected', 'Assume Gamma Corrected'],
                  ['premultiplyAlpha', 'Premultiply Alpha'],
                  ['useRedmean', 'Use Redmean Distance'],
                  ['wrappedX', 'Wrap Edge X'],
                  ['wrappedY', 'Wrap Edge Y'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center justify-between text-xs text-slate-300"
                >
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={config[key]}
                    onChange={(e) => setConfig((prev) => ({ ...prev, [key]: e.target.checked }))}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-teal-500"
                  />
                </label>
              ))}
              <label className="flex cursor-pointer items-center justify-between text-xs text-slate-300">
                <span>Compressed Disk Cache</span>
                <input
                  type="checkbox"
                  checked={config.diskCache.enabled}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      diskCache: { ...prev.diskCache, enabled: e.target.checked },
                    }))
                  }
                  className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-teal-500"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between text-xs text-slate-300">
                <span>Deposterize Prepass</span>
                <input
                  type="checkbox"
                  checked={config.deposterize.enabled}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      deposterize: { ...prev.deposterize, enabled: e.target.checked },
                    }))
                  }
                  className="h-4 w-4 rounded border-slate-600 bg-slate-800 accent-teal-500"
                />
              </label>
              {config.deposterize.enabled && (
                <div className="space-y-3 pt-1">
                  <ControlSlider
                    label="Deposterize Passes"
                    value={config.deposterize.passes}
                    min={1}
                    max={4}
                    onChange={(v) =>
                      setConfig((prev) => ({
                        ...prev,
                        deposterize: { ...prev.deposterize, passes: v },
                      }))
                    }
                  />
                  <ControlSlider
                    label="Deposterize Threshold"
                    value={config.deposterize.threshold}
                    min={1}
                    max={128}
                    onChange={(v) =>
                      setConfig((prev) => ({
                        ...prev,
                        deposterize: { ...prev.deposterize, threshold: v },
                      }))
                    }
                  />
                </div>
              )}
            </section>
          </aside>

          {/* Preview Canvas Area */}
          <main className="order-1 relative flex min-h-[380px] flex-1 flex-col bg-[#0b0e14] lg:order-2 lg:min-h-0">
            {/* Workspace Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-[#0e121b]/70 px-4 py-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-0.5 text-xs text-slate-400">Samples</span>
                {SAMPLE_SPRITES.map((sprite) => (
                  <button
                    key={sprite.id}
                    type="button"
                    onClick={() => handleSelectSample(sprite.id)}
                    className={`rounded border px-2 py-1 text-xs font-medium transition whitespace-nowrap ${
                      selectedSampleId === sprite.id
                        ? 'border-teal-500/70 bg-teal-500/15 text-teal-300'
                        : 'border-slate-800 bg-[#111622] text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    {sprite.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded border border-slate-800 bg-[#111622] px-2 py-1 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-slate-100 whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfig(DEFAULT_CONFIG);
                    showNotice('Restored CrystalGlass v2.1.0 defaults');
                  }}
                  className="inline-flex items-center gap-1 rounded border border-slate-800 bg-[#111622] px-2 py-1 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-slate-100 whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex overflow-hidden rounded-md border border-slate-800 bg-[#111622]">
                  <button
                    type="button"
                    onClick={() => setViewMode('side-by-side')}
                    className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium transition whitespace-nowrap ${
                      viewMode === 'side-by-side'
                        ? 'bg-slate-800 text-slate-100'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Columns2 className="h-3.5 w-3.5" />
                    Side-by-Side
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('split')}
                    className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium transition whitespace-nowrap ${
                      viewMode === 'split'
                        ? 'bg-slate-800 text-slate-100'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <SplitSquareHorizontal className="h-3.5 w-3.5" />
                    Split
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <label htmlFor="canvas-zoom" className="text-xs text-slate-400">
                    Zoom
                  </label>
                  <input
                    id="canvas-zoom"
                    type="range"
                    min={1}
                    max={28}
                    step={0.5}
                    value={zoom}
                    onChange={(e) => setZoom(parseFloat(e.target.value))}
                    className="h-1.5 w-20 cursor-pointer appearance-none rounded bg-slate-800"
                  />
                  <span className="w-9 font-mono text-xs tabular-nums text-slate-300">
                    {zoom.toFixed(1)}×
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Dark checkerboard background"
                    onClick={() => setBgMode('checker-dark')}
                    className={`h-5 w-5 rounded border checkerboard bg-[#111622] ${
                      bgMode === 'checker-dark' ? 'border-teal-400' : 'border-slate-700'
                    }`}
                  />
                  <button
                    type="button"
                    aria-label="Light checkerboard background"
                    onClick={() => setBgMode('checker-light')}
                    className={`h-5 w-5 rounded border checkerboard-light bg-slate-200 ${
                      bgMode === 'checker-light' ? 'border-teal-400' : 'border-slate-700'
                    }`}
                  />
                  <input
                    type="color"
                    aria-label="Solid canvas background color"
                    value={bgColor}
                    onChange={(e) => {
                      setBgColor(e.target.value);
                      setBgMode('solid');
                    }}
                    className="h-5 w-5 cursor-pointer rounded border border-slate-700 bg-transparent p-0"
                  />
                </div>
              </div>
            </div>

            <CanvasPreview
              sourceImage={sourceImage}
              result={result}
              viewMode={viewMode}
              zoom={zoom}
              setLinear={config.setLinear}
              bgMode={bgMode}
              bgColor={bgColor}
            />
          </main>
        </div>
      )}

      {/* SMAPI Diagnostic Log Analyzer */}
      {activeTab === 'diagnostics' && (
        <LogAnalyzerView rawLog={rawLog} onChangeLog={setRawLog} onNotify={showNotice} />
      )}

      {/* Config.toml & Setup */}
      {activeTab === 'config' && (
        <ConfigView config={config} onNotify={showNotice} />
      )}

      {/* Drag & Drop Overlay */}
      {isDragOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#0b0e14]/85 ring-2 ring-inset ring-teal-500">
          <div className="rounded-lg border border-teal-500/50 bg-[#101520] px-6 py-4 text-sm font-medium text-teal-300">
            Drop a sprite image (.png) or SMAPI log (.txt) to inspect
          </div>
        </div>
      )}

      {/* Notice Toast */}
      {notice && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed bottom-4 right-4 z-40 rounded-md border border-slate-700 bg-[#121722] px-3.5 py-2 text-xs text-slate-200 shadow-lg"
        >
          {notice}
        </div>
      )}
    </div>
  );
}
