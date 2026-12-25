import { useEffect, useRef, useState } from 'react';
import type { ResampleResult } from '../engine/types';

export type ViewMode = 'side-by-side' | 'split';

interface CanvasPreviewProps {
  sourceImage: ImageData | null;
  result: ResampleResult | null;
  viewMode: ViewMode;
  zoom: number;
  setLinear: boolean;
  bgMode: 'checker-dark' | 'checker-light' | 'solid';
  bgColor: string;
}

function drawToCanvas(canvas: HTMLCanvasElement | null, data: ImageData | null) {
  if (!canvas || !data) return;
  if (canvas.width !== data.width || canvas.height !== data.height) {
    canvas.width = data.width;
    canvas.height = data.height;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.putImageData(data, 0, 0);
}

export function CanvasPreview({
  sourceImage,
  result,
  viewMode,
  zoom,
  setLinear,
  bgMode,
  bgColor,
}: CanvasPreviewProps) {
  const srcCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dstCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const splitSrcCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const splitDstCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [splitPos, setSplitPos] = useState(50);
  const [dragging, setDragging] = useState(false);
  const splitBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    drawToCanvas(srcCanvasRef.current, sourceImage);
    drawToCanvas(splitSrcCanvasRef.current, sourceImage);
  }, [sourceImage, viewMode]);

  useEffect(() => {
    drawToCanvas(dstCanvasRef.current, result?.imageData ?? null);
    drawToCanvas(splitDstCanvasRef.current, result?.imageData ?? null);
  }, [result, viewMode]);

  const updateSplitFromClientX = (clientX: number) => {
    const el = splitBoxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPos(Math.max(0, Math.min(100, pct)));
  };

  if (!sourceImage || !result) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-zinc-500">
        No sprite loaded.
      </div>
    );
  }

  const displayWidth = Math.round(sourceImage.width * zoom);
  const displayHeight = Math.round(sourceImage.height * zoom);
  const bgClass =
    bgMode === 'checker-dark'
      ? 'checkerboard bg-zinc-900'
      : bgMode === 'checker-light'
        ? 'checkerboard-light bg-zinc-200'
        : '';
  const bgStyle = bgMode === 'solid' ? { backgroundColor: bgColor } : undefined;
  const samplingClass = setLinear ? 'smooth-sampling' : 'pixelated';

  if (viewMode === 'split') {
    return (
      <div className="flex flex-1 flex-col items-center justify-center overflow-auto p-6">
        <div
          ref={splitBoxRef}
          className={`relative select-none overflow-hidden rounded-lg border border-zinc-800 shadow-xl ${bgClass}`}
          style={{
            ...bgStyle,
            width: displayWidth,
            height: displayHeight,
            minWidth: displayWidth,
            minHeight: displayHeight,
          }}
          onPointerDown={(e) => {
            setDragging(true);
            e.currentTarget.setPointerCapture(e.pointerId);
            updateSplitFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!dragging) return;
            updateSplitFromClientX(e.clientX);
          }}
          onPointerUp={(e) => {
            setDragging(false);
            e.currentTarget.releasePointerCapture(e.pointerId);
          }}
        >
          <canvas
            ref={splitDstCanvasRef}
            className={`absolute inset-0 h-full w-full ${samplingClass}`}
          />
          <div
            className="absolute inset-0 overflow-hidden"
            style={{ clipPath: `inset(0 ${100 - splitPos}% 0 0)` }}
          >
            <canvas
              ref={splitSrcCanvasRef}
              className="absolute inset-0 h-full w-full pixelated"
            />
          </div>
          <div
            className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]"
            style={{ left: `${splitPos}%` }}
          >
            <div className="absolute left-1/2 top-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-emerald-300 bg-zinc-950/90 text-[10px] font-bold text-emerald-300">
              ↔
            </div>
          </div>
          <span className="pointer-events-none absolute left-2 top-2 rounded bg-zinc-950/75 px-2 py-0.5 text-[11px] font-medium text-zinc-200">
            Original ({sourceImage.width}×{sourceImage.height})
          </span>
          <span className="pointer-events-none absolute right-2 top-2 rounded bg-zinc-950/75 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
            Resampled ({result.width}×{result.height})
          </span>
        </div>
        <p className="mt-3 text-xs text-zinc-500">
          Drag horizontally across the sprite to compare Original vs Resampled.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-wrap items-center justify-center gap-8 overflow-auto p-6">
      <div className="flex flex-col items-center gap-2">
        <div
          className={`flex items-center justify-center overflow-hidden rounded-lg border border-zinc-800 shadow-lg ${bgClass}`}
          style={{
            ...bgStyle,
            width: displayWidth,
            height: displayHeight,
          }}
        >
          <canvas ref={srcCanvasRef} className="h-full w-full pixelated" />
        </div>
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <span className="font-medium text-zinc-200">Original</span>
          <span className="font-mono">
            {sourceImage.width}×{sourceImage.height}
          </span>
        </div>
      </div>

      <div className="flex flex-col items-center gap-2">
        <div
          className={`flex items-center justify-center overflow-hidden rounded-lg border border-emerald-500/40 shadow-lg ${bgClass}`}
          style={{
            ...bgStyle,
            width: displayWidth,
            height: displayHeight,
          }}
        >
          <canvas ref={dstCanvasRef} className={`h-full w-full ${samplingClass}`} />
        </div>
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <span className="font-medium text-emerald-300">Resampled</span>
          <span className="font-mono">
            {result.width}×{result.height}
          </span>
          <span className="font-mono text-zinc-500">({result.elapsedMs.toFixed(1)} ms)</span>
        </div>
      </div>
    </div>
  );
}
