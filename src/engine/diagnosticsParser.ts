export interface DiagInitSummary {
  timestamp: string;
  platform: string;
  arch: string;
  cores: number;
  workers: number;
  profile: string;
  maxScale: number;
  overScale: string;
  forceOverScale: boolean;
  blockCompression: boolean;
  fileCache: string;
  cacheDir: string;
  residentMax: string;
  suspendedMax: string;
  ephemeralGc: string;
  availMem: string;
}

export interface DiagHealthSnapshot {
  timestamp: string;
  frames: number;
  drawAvgMs: number;
  remAvgMs: number;
  stalls: number;
  resampled: number;
  uploads: number;
  uploadAvgMs: number;
  uploadMaxMs: number;
  suspended: number;
  resurrected: number;
  diskHits: number;
  diskMisses: number;
  diskHitRatePct: number;
  diskSaves: number;
  diskErrors: number;
  heap: string;
  vram: string;
  resident: string;
  suspendedMem: string;
  purges: number;
  nonPot: number;
  errors: number;
  lastError: string | null;
}

export interface DiagFinding {
  severity: 'ok' | 'warn' | 'error';
  title: string;
  detail: string;
}

export interface ParsedDiagnosticsReport {
  smapiHeader: string | null;
  modVersionHeader: string | null;
  init: DiagInitSummary | null;
  snapshots: DiagHealthSnapshot[];
  events: Array<{ timestamp: string; message: string }>;
  errorLines: Array<{ timestamp: string; message: string }>;
  summary: {
    totalFrames: number;
    avgDrawMs: number;
    avgRemMs: number;
    totalStalls: number;
    maxUploadMs: number;
    latestDiskHitRatePct: number;
    totalDiskHits: number;
    totalDiskMisses: number;
    totalPurges: number;
    totalNonPot: number;
    totalErrors: number;
    latestHeap: string;
    latestVram: string;
  };
  findings: DiagFinding[];
}

const TIMESTAMP_RE = /^\[?(\d{2}:\d{2}:\d{2})\b/;

function extractTimestamp(line: string): string {
  const m = line.match(TIMESTAMP_RE);
  return m ? m[1] : '--:--:--';
}

function parseInitLine(line: string): DiagInitSummary | null {
  if (!line.includes('[Diag][Init]')) return null;
  const grab = (key: string) => {
    const m = line.match(new RegExp(`${key}=([^\\s]+)`));
    return m ? m[1] : '';
  };
  const grabSize = (key: string) => {
    const m = line.match(new RegExp(`${key}=([\\d.]+(?:\\s*[A-Za-z]+)?)`));
    return m ? m[1] : '0 B';
  };
  const cacheDirMatch = line.match(/CacheDir='([^']*)'/);
  const fileCacheMatch = line.match(/FileCache=([^\s]+(?:\s+Max=[^\)]+\))?)/);
  const fcFull = line.match(/FileCache=([A-Za-z]+\([^)]+\))/);

  return {
    timestamp: extractTimestamp(line),
    platform: grab('Platform') || 'Unknown',
    arch: grab('Arch') || 'Unknown',
    cores: Number.parseInt(grab('Cores'), 10) || 0,
    workers: Number.parseInt(grab('Workers'), 10) || 0,
    profile: grab('Profile') || 'Auto',
    maxScale: Number.parseInt(grab('MaxScale'), 10) || 0,
    overScale: grab('OverScale') || '0',
    forceOverScale: grab('ForceOverScale').toLowerCase() === 'true',
    blockCompression: grab('BlockCompression').toLowerCase() === 'true',
    fileCache: fcFull ? fcFull[1] : fileCacheMatch ? fileCacheMatch[1] : 'Unknown',
    cacheDir: cacheDirMatch ? cacheDirMatch[1] : '',
    residentMax: grabSize('ResidentMax'),
    suspendedMax: grabSize('SuspendedMax'),
    ephemeralGc: grab('EphemeralGC') || '0ms',
    availMem: grabSize('AvailMem'),
  };
}

function parseHealthLine(line: string): DiagHealthSnapshot | null {
  if (!line.includes('[Diag][Health]')) return null;

  const num = (re: RegExp) => {
    const m = line.match(re);
    return m ? Number.parseFloat(m[1]) : 0;
  };
  const str = (re: RegExp) => {
    const m = line.match(re);
    return m ? m[1] : '0 B';
  };
  const lastErrMatch = line.match(/LastErr='([^']*)'/);

  return {
    timestamp: extractTimestamp(line),
    frames: num(/Frames=(\d+)/),
    drawAvgMs: num(/DrawAvg=([-\d.]+)ms/),
    remAvgMs: num(/RemAvg=([-\d.]+)ms/),
    stalls: num(/Stalls=(\d+)/),
    resampled: num(/Resampled=(\d+)/),
    uploads: num(/Uploads=(\d+)\(/),
    uploadAvgMs: num(/avg=([-\d.]+)ms/),
    uploadMaxMs: num(/max=([-\d.]+)ms/),
    suspended: num(/Susp=(\d+)/),
    resurrected: num(/Resur=(\d+)/),
    diskHits: num(/Hit:(\d+)/),
    diskMisses: num(/Miss:(\d+)/),
    diskHitRatePct: num(/Miss:\d+\(([-\d.]+)%\)/),
    diskSaves: num(/Save:(\d+)/),
    diskErrors: num(/Err:(\d+)/),
    heap: str(/Heap:([^\s]+(?:\s+[A-Za-z]+)?)(?=\s+VRAM:)/),
    vram: str(/VRAM:([^\s]+(?:\s+[A-Za-z]+)?)(?=\s+Res:)/),
    resident: str(/Res:([^\s]+(?:\s+[A-Za-z]+)?)(?=\s+Susp:)/),
    suspendedMem: str(/Susp:([^\s]+(?:\s+[A-Za-z]+)?)(?=\s+Purges=)/),
    purges: num(/Purges=(\d+)/),
    nonPot: num(/NonPOT=(\d+)/),
    errors: num(/Errors=(\d+)/),
    lastError: lastErrMatch ? lastErrMatch[1] : null,
  };
}

export function parseSmapiDiagnostics(rawLog: string): ParsedDiagnosticsReport {
  const lines = rawLog.split(/\r?\n/);
  let smapiHeader: string | null = null;
  let modVersionHeader: string | null = null;
  let init: DiagInitSummary | null = null;
  const snapshots: DiagHealthSnapshot[] = [];
  const events: Array<{ timestamp: string; message: string }> = [];
  const errorLines: Array<{ timestamp: string; message: string }> = [];

  let staleCacheWarnings = 0;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (!smapiHeader && /SMAPI (?:v|[\d.])[\d.]+/.test(line)) {
      const idx = line.indexOf('SMAPI ');
      smapiHeader = line.slice(idx);
    }

    if (!modVersionHeader) {
      const m = line.match(/CrystalGlass\s+\d+\.\d+\.\d+.*$/);
      if (m) modVersionHeader = m[0];
    }

    if (line.includes('Texture Cache File out of date')) {
      staleCacheWarnings += 1;
      continue;
    }

    if (line.includes('[Diag][Init]')) {
      const parsed = parseInitLine(line);
      if (parsed) init = parsed;
      continue;
    }

    if (line.includes('[Diag][Health]')) {
      const parsed = parseHealthLine(line);
      if (parsed) snapshots.push(parsed);
      continue;
    }

    if (line.includes('[Diag][Error]')) {
      const idx = line.indexOf('[Diag][Error]');
      errorLines.push({
        timestamp: extractTimestamp(line),
        message: line.slice(idx + '[Diag][Error]'.length).trim(),
      });
      continue;
    }

    if (line.includes('[Diag]')) {
      const idx = line.indexOf('[Diag]');
      events.push({
        timestamp: extractTimestamp(line),
        message: line.slice(idx + '[Diag]'.length).trim(),
      });
      continue;
    }

    if (/\bERROR\b/.test(line) && (line.includes('CrystalGlass') || line.includes('SpriteMaster') || line.includes('SMAPI'))) {
      errorLines.push({
        timestamp: extractTimestamp(line),
        message: line,
      });
    }
  }

  const totalFrames = snapshots.reduce((sum, s) => sum + s.frames, 0);
  const weightedDraw =
    totalFrames > 0
      ? snapshots.reduce((sum, s) => sum + s.drawAvgMs * s.frames, 0) / totalFrames
      : snapshots.length > 0
        ? snapshots.reduce((sum, s) => sum + s.drawAvgMs, 0) / snapshots.length
        : 0;
  const weightedRem =
    totalFrames > 0
      ? snapshots.reduce((sum, s) => sum + s.remAvgMs * s.frames, 0) / totalFrames
      : snapshots.length > 0
        ? snapshots.reduce((sum, s) => sum + s.remAvgMs, 0) / snapshots.length
        : 0;
  const totalStalls = snapshots.reduce((sum, s) => sum + s.stalls, 0);
  const maxUploadMs = snapshots.reduce((max, s) => Math.max(max, s.uploadMaxMs), 0);

  const latest = snapshots.length > 0 ? snapshots[snapshots.length - 1] : null;
  const latestDiskHitRatePct = latest ? latest.diskHitRatePct : 0;
  const totalDiskHits = latest ? latest.diskHits : 0;
  const totalDiskMisses = latest ? latest.diskMisses : 0;
  const totalPurges = latest ? latest.purges : 0;
  const totalNonPot = latest ? latest.nonPot : 0;
  const totalErrors = Math.max(latest ? latest.errors : 0, errorLines.length);

  const findings: DiagFinding[] = [];

  if (snapshots.length > 0) {
    if (weightedRem >= 4 && totalStalls <= Math.max(5, totalFrames * 0.01)) {
      findings.push({
        severity: 'ok',
        title: 'Frame budget nominal',
        detail: `Average draw time ${weightedDraw.toFixed(2)} ms with +${weightedRem.toFixed(2)} ms remaining per frame and minimal stalls (${totalStalls}).`,
      });
    } else if (weightedRem < 0 || totalStalls > Math.max(15, totalFrames * 0.05)) {
      findings.push({
        severity: 'warn',
        title: 'Frame budget pressure detected',
        detail: `Average remaining frame time is ${weightedRem.toFixed(2)} ms across ${totalStalls} stalls. Switch to the Performance profile (MaxScale 3x) to reduce GPU/CPU load.`,
      });
    } else {
      findings.push({
        severity: 'ok',
        title: 'Frame pacing stable',
        detail: `Average draw time ${weightedDraw.toFixed(2)} ms with ${weightedRem.toFixed(2)} ms headroom and ${totalStalls} stalls.`,
      });
    }

    if (maxUploadMs > 25) {
      findings.push({
        severity: 'warn',
        title: 'Texture upload spike observed',
        detail: `Peak synchronous texture upload reached ${maxUploadMs.toFixed(2)} ms. Large sprite sheets may cause a brief hitch during initial load.`,
      });
    } else {
      findings.push({
        severity: 'ok',
        title: 'Texture upload latency low',
        detail: `Peak upload time stayed at ${maxUploadMs.toFixed(2)} ms, keeping main-thread frame pacing smooth.`,
      });
    }

    if (totalDiskHits + totalDiskMisses > 0) {
      if (latestDiskHitRatePct >= 50) {
        findings.push({
          severity: 'ok',
          title: 'Disk cache accelerating loads',
          detail: `${latestDiskHitRatePct.toFixed(1)}% hit rate (${totalDiskHits} hits / ${totalDiskMisses} misses), skipping redundant CPU upscaling.`,
        });
      } else {
        findings.push({
          severity: 'ok',
          title: 'Disk cache warming up',
          detail: `${latestDiskHitRatePct.toFixed(1)}% hit rate on this session (${latest?.diskSaves ?? 0} sprites saved). Subsequent launches will hit cache immediately.`,
        });
      }
    }

    if (totalPurges > 0) {
      findings.push({
        severity: 'warn',
        title: 'Memory pressure purges triggered',
        detail: `${totalPurges} memory purge(s) occurred. Consider lowering Resident/Suspended cache caps or switching to Performance profile.`,
      });
    }
  } else if (init) {
    findings.push({
      severity: 'ok',
      title: 'Startup summary captured',
      detail: `CrystalGlass initialized on ${init.platform} (${init.arch}) using ${init.workers}/${init.cores} workers and profile ${init.profile}. Play for 15+ seconds to capture health snapshots.`,
    });
  } else if (modVersionHeader) {
    findings.push({
      severity: 'ok',
      title: 'CrystalGlass loaded cleanly (Debug Mode OFF)',
      detail: `Detected ${modVersionHeader}. Enable Debug Mode in GMCM or run "cg debug on" to capture 15s FPS, upload latency, and disk cache telemetry.`,
    });
  }

  if (staleCacheWarnings > 0) {
    findings.push({
      severity: 'warn',
      title: `${staleCacheWarnings} outdated disk cache warning(s) detected`,
      detail:
        'Stale cache files caused repeated [Fetch] warnings and re-upscaling. Update to CrystalGlass v2.0.1+ for deterministic ResampleConfigHash and silent stale-cache eviction.',
    });
  }

  if (totalErrors > 0) {
    findings.push({
      severity: 'error',
      title: `${totalErrors} error(s) captured`,
      detail: latest?.lastError ?? errorLines[0]?.message ?? 'Inspect captured error lines below.',
    });
  } else if (snapshots.length > 0 || init || modVersionHeader) {
    findings.push({
      severity: 'ok',
      title: 'Zero runtime errors',
      detail: 'No CrystalGlass exceptions or GL fallback failures were recorded in this log.',
    });
  }

  return {
    smapiHeader,
    modVersionHeader,
    init,
    snapshots,
    events,
    errorLines,
    summary: {
      totalFrames,
      avgDrawMs: weightedDraw,
      avgRemMs: weightedRem,
      totalStalls,
      maxUploadMs,
      latestDiskHitRatePct,
      totalDiskHits,
      totalDiskMisses,
      totalPurges,
      totalNonPot,
      totalErrors,
      latestHeap: latest?.heap ?? '—',
      latestVram: latest?.vram ?? '—',
    },
    findings,
  };
}

export const SAMPLE_DIAGNOSTIC_LOG = `[19:22:01 INFO  SMAPI] SMAPI 4.5.2.6 with Stardew Valley 1.6.15.3 on Android Unix 36.0.0.0
[19:22:04 INFO  CrystalGlass] CrystalGlass 2.1.0 (Android, Release, by AetherWorks)
[19:22:06 INFO  CrystalGlass] [Diag][Init] Platform=Android Arch=Arm64 Cores=8 Workers=2 Profile=Auto Scaler=xBRZ MaxScale=3 OverScale=0 ForceOverScale=False Text=False/False DispatchCap=3 BlockCompression=False FileCache=True(None, Max=256 MiB) CacheDir='/data/user/0/abc.smapi.gameloader/files/StardewValley/Mods/CrystalGlass' ResidentMax=48 MiB SuspendedMax=96 MiB EphemeralGC=0ms AvailMem=7.42 GiB
[19:22:09 INFO  CrystalGlass] [Diag] MemoryFailPoint not supported on this runtime; switched to GCMemoryInfo pressure monitor.
[19:22:21 INFO  CrystalGlass] [Diag][Health] Frames=884 DrawAvg=5.12ms RemAvg=11.48ms Stalls=1 | Resampled=48 Uploads=48(avg=1.84ms max=6.40ms) Susp=4 Resur=1 | DiskCache=Hit:31/Miss:17(64.6%) Save:17 Err:0 | Mem=Heap:88.4 MiB VRAM:24.6 MiB Res:18.2 MiB Susp:3.4 MiB Purges=0 NonPOT=2 Errors=0
[19:22:36 INFO  CrystalGlass] [Diag][Health] Frames=898 DrawAvg=4.68ms RemAvg=11.95ms Stalls=0 | Resampled=76 Uploads=28(avg=1.22ms max=4.15ms) Susp=9 Resur=3 | DiskCache=Hit:56/Miss:20(73.7%) Save:20 Err:0 | Mem=Heap:94.1 MiB VRAM:31.8 MiB Res:24.5 MiB Susp:5.9 MiB Purges=0 NonPOT=3 Errors=0
[19:22:51 INFO  CrystalGlass] [Diag][Health] Frames=900 DrawAvg=4.41ms RemAvg=12.24ms Stalls=0 | Resampled=92 Uploads=16(avg=0.95ms max=3.02ms) Susp=12 Resur=5 | DiskCache=Hit:71/Miss:21(77.2%) Save:21 Err:0 | Mem=Heap:96.8 MiB VRAM:35.2 MiB Res:27.1 MiB Susp:7.1 MiB Purges=0 NonPOT=3 Errors=0`;
