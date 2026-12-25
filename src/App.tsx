import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns2,
  Download,
  FileJson,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  SplitSquareHorizontal,
  Upload,
} from 'lucide-react';
import { CanvasPreview, type ViewMode } from './components/CanvasPreview';
import { ControlSlider } from './components/ControlSlider';
import { runResamplePipeline } from './engine/pipeline';
import { SAMPLE_SPRITES } from './engine/samples';
import {
  DEFAULT_CONFIG,
  SCALER_SCALES,
  toClearGlassesJson,
  type ClearGlassesConfig,
  type ScalerType,
} from './engine/types';

function loadImageToImageData(file: File): Promise<{ name: string; data: ImageData }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        // Keep uploaded sprites responsive in browser preview (max 256px edge)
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
  const [config, setConfig] = useState<ClearGlassesConfig>(DEFAULT_CONFIG);
  const [selectedSampleId, setSelectedSampleId] = useState<string>(SAMPLE_SPRITES[0].id);
  const [sourceName, setSourceName] = useState<string>(SAMPLE_SPRITES[0].label);
  const [sourceImage, setSourceImage] = useState<ImageData>(() =>
    SAMPLE_SPRITES[0].getImageData()
  );
  const [viewMode, setViewMode] = useState<ViewMode>('side-by-side');
  const [zoom, setZoom] = useState<number>(18);
  const [bgMode, setBgMode] = useState<'checker-dark' | 'checker-light' | 'solid'>('checker-dark');
  const [bgColor, setBgColor] = useState<string>('#2e4057');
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

  // Adjust default zoom when sprite dimensions change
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
    try {
      const loaded = await loadImageToImageData(file);
      setSelectedSampleId('');
      setSourceName(loaded.name);
      setSourceImage(loaded.data);
      showNotice(`Loaded ${loaded.name} (${loaded.data.width}×${loaded.data.height})`);
    } catch {
      showNotice('Could not read that image file.');
    }
  };

  const handleScalerChange = (scaler: ScalerType) => {
    const allowed = SCALER_SCALES[scaler];
    const nextScale = allowed.includes(config.scale) ? config.scale : allowed[0];
    setConfig((prev) => ({ ...prev, scaler, scale: nextScale }));
  };

  const handleApplyAndroidPreset = () => {
    setConfig((prev) => ({
      ...prev,
      enabled: true,
      scaler: 'EPX',
      scale: 2,
      setLinear: true,
      assumeGammaCorrected: true,
      premultiplyAlpha: true,
      useRedmean: false,
      deposterize: { ...prev.deposterize, enabled: false },
      filters: {
        enabled: true,
        saturation: -15,
        brightness: 0,
        temperature: 0,
      },
    }));
    showNotice('Applied lightweight Android-friendly preset (EPX 2x)');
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
      downloadBlob(blob, `${base}-${config.scaler.toLowerCase()}-${config.scale}x.png`);
    }, 'image/png');
  };

  const handleExportConfig = () => {
    const payload = JSON.stringify(toClearGlassesJson(config), null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    downloadBlob(blob, 'config.json');
    showNotice('Exported Clear Glasses config.json');
  };

  const allowedScales = SCALER_SCALES[config.scaler];

  return (
    <div
      className="flex h-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100"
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
      {/* Top Toolbar */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900/90 px-4">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold leading-tight text-zinc-100">
              Clear Glasses <span className="font-mono text-xs font-normal text-zinc-500">v0.2.5</span>
            </h1>
            <p className="text-[11px] text-zinc-400">
              Pixel resampling &amp; filter preview workbench
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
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
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload Sprite
          </button>
          <button
            type="button"
            onClick={handleApplyAndroidPreset}
            className="hidden items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700 sm:flex"
            title="Apply lightweight EPX 2x profile suited for mobile GPUs"
          >
            <Smartphone className="h-3.5 w-3.5 text-emerald-400" />
            Mobile Preset
          </button>
          <button
            type="button"
            onClick={() => {
              setConfig(DEFAULT_CONFIG);
              showNotice('Restored default Config.cs values');
            }}
            className="flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
            title="Reset to Clear Glasses defaults"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
          <button
            type="button"
            onClick={handleExportConfig}
            className="hidden items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700 md:flex"
          >
            <FileJson className="h-3.5 w-3.5" />
            config.json
          </button>
          <button
            type="button"
            onClick={handleDownloadPng}
            className="flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-500"
          >
            <Download className="h-3.5 w-3.5" />
            Export PNG
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Controls Sidebar */}
        <aside className="flex w-full shrink-0 flex-col gap-5 overflow-y-auto border-b border-zinc-800 bg-zinc-900/50 p-4 lg:w-80 lg:border-b-0 lg:border-r">
          {/* Core Resample Section */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Resampling
              </h2>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={config.enabled}
                  onChange={(e) => setConfig((prev) => ({ ...prev, enabled: e.target.checked }))}
                  className="rounded border-zinc-600 bg-zinc-800 accent-emerald-500"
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
                  className={`rounded border px-2 py-1.5 text-xs font-medium transition ${
                    config.scaler === s
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>

            <div>
              <div className="mb-1 text-xs text-zinc-300">Scale Factor</div>
              <div className="flex gap-1.5">
                {allowedScales.map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, scale: sc }))}
                    className={`flex-1 rounded border py-1 font-mono text-xs transition ${
                      config.scale === sc
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700'
                    }`}
                  >
                    {sc}×
                  </button>
                ))}
              </div>
            </div>
          </section>

          <hr className="border-zinc-800" />

          {/* Scaler Parameters */}
          {(config.scaler === 'xBRZ' || config.scaler === 'xBREPX' || config.scaler === 'EPX') && (
            <section className="space-y-3">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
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
                <label className="flex cursor-pointer items-center justify-between text-xs text-zinc-300">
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
                    className="rounded border-zinc-600 bg-zinc-800 accent-emerald-500"
                  />
                </label>
              )}
            </section>
          )}

          {config.scaler === 'SuperXBR' && (
            <section className="space-y-3">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                SuperXBR Parameters
              </h2>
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

          <hr className="border-zinc-800" />

          {/* Colour Adjustment Filters */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Colour Filters
              </h2>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={config.filters.enabled}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      filters: { ...prev.filters, enabled: e.target.checked },
                    }))
                  }
                  className="rounded border-zinc-600 bg-zinc-800 accent-emerald-500"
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

          <hr className="border-zinc-800" />

          {/* Pipeline Flags */}
          <section className="space-y-2.5">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Pipeline Options
            </h2>
            {(
              [
                ['setLinear', 'Linear Sampling (SetLinear)'],
                ['assumeGammaCorrected', 'Assume Gamma Corrected'],
                ['premultiplyAlpha', 'Premultiply Alpha'],
                ['useRedmean', 'Use Redmean Distance'],
                ['wrappedX', 'Wrap Edge X'],
                ['wrappedY', 'Wrap Edge Y'],
              ] as const
            ).map(([key, label]) => (
              <label
                key={key}
                className="flex cursor-pointer items-center justify-between text-xs text-zinc-300"
              >
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={config[key]}
                  onChange={(e) => setConfig((prev) => ({ ...prev, [key]: e.target.checked }))}
                  className="rounded border-zinc-600 bg-zinc-800 accent-emerald-500"
                />
              </label>
            ))}
            <label className="flex cursor-pointer items-center justify-between text-xs text-zinc-300">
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
                className="rounded border-zinc-600 bg-zinc-800 accent-emerald-500"
              />
            </label>
            {config.deposterize.enabled && (
              <div className="space-y-2.5 rounded-md border border-zinc-800 bg-zinc-950/60 p-2.5">
                <ControlSlider
                  label="Passes"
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
                  label="Threshold"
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

        {/* Preview Workspace */}
        <main className="relative flex min-h-0 flex-1 flex-col bg-zinc-950">
          {/* Preview Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-900/40 px-4 py-2">
            {/* Sample Sprites */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-medium text-zinc-500">Samples:</span>
              {SAMPLE_SPRITES.map((sprite) => (
                <button
                  key={sprite.id}
                  type="button"
                  onClick={() => handleSelectSample(sprite.id)}
                  className={`rounded border px-2 py-1 text-xs transition ${
                    selectedSampleId === sprite.id
                      ? 'border-emerald-500/70 bg-emerald-500/15 text-emerald-300'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                  }`}
                >
                  {sprite.label}
                </button>
              ))}
            </div>

            {/* View & Zoom Controls */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex overflow-hidden rounded-md border border-zinc-800">
                <button
                  type="button"
                  onClick={() => setViewMode('side-by-side')}
                  className={`flex items-center gap-1 px-2.5 py-1 text-xs transition ${
                    viewMode === 'side-by-side'
                      ? 'bg-zinc-700 text-zinc-100'
                      : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Columns2 className="h-3.5 w-3.5" />
                  Side-by-Side
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('split')}
                  className={`flex items-center gap-1 px-2.5 py-1 text-xs transition ${
                    viewMode === 'split'
                      ? 'bg-zinc-700 text-zinc-100'
                      : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <SplitSquareHorizontal className="h-3.5 w-3.5" />
                  Split
                </button>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-zinc-400">Zoom</span>
                <input
                  type="range"
                  min={1}
                  max={28}
                  step={0.5}
                  value={zoom}
                  onChange={(e) => setZoom(parseFloat(e.target.value))}
                  className="h-1.5 w-24 cursor-pointer appearance-none rounded bg-zinc-800"
                />
                <span className="w-9 font-mono text-[11px] text-zinc-300">
                  {zoom.toFixed(1)}×
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setBgMode('checker-dark')}
                  title="Dark checkerboard"
                  className={`h-5 w-5 rounded border checkerboard bg-zinc-900 ${
                    bgMode === 'checker-dark' ? 'border-emerald-400' : 'border-zinc-700'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setBgMode('checker-light')}
                  title="Light checkerboard"
                  className={`h-5 w-5 rounded border checkerboard-light bg-zinc-200 ${
                    bgMode === 'checker-light' ? 'border-emerald-400' : 'border-zinc-700'
                  }`}
                />
                <input
                  type="color"
                  value={bgColor}
                  onChange={(e) => {
                    setBgColor(e.target.value);
                    setBgMode('solid');
                  }}
                  title="Solid background color"
                  className="h-5 w-5 cursor-pointer rounded border border-zinc-700 bg-transparent p-0"
                />
              </div>
            </div>
          </div>

          {/* Canvas Area */}
          <CanvasPreview
            sourceImage={sourceImage}
            result={result}
            viewMode={viewMode}
            zoom={zoom}
            setLinear={config.setLinear}
            bgMode={bgMode}
            bgColor={bgColor}
          />

          {/* Drop Overlay */}
          {isDragOver && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-zinc-950/80 ring-2 ring-inset ring-emerald-500">
              <div className="rounded-lg border border-emerald-500/50 bg-zinc-900 px-6 py-4 text-sm font-medium text-emerald-300">
                Drop a sprite image to preview
              </div>
            </div>
          )}

          {/* Toast */}
          {notice && (
            <div className="pointer-events-none absolute bottom-4 right-4 rounded-md border border-zinc-700 bg-zinc-900/95 px-3 py-2 text-xs text-zinc-200 shadow-lg">
              {notice}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
