import { useMemo, useRef } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Trash2, Upload } from 'lucide-react';
import { parseSmapiDiagnostics, SAMPLE_DIAGNOSTIC_LOG } from '../engine/diagnosticsParser';

interface LogAnalyzerViewProps {
  rawLog: string;
  onChangeLog: (next: string) => void;
  onNotify: (msg: string) => void;
}

export function LogAnalyzerView({ rawLog, onChangeLog, onNotify }: LogAnalyzerViewProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const report = useMemo(() => parseSmapiDiagnostics(rawLog), [rawLog]);
  const hasParsedData =
    report.init !== null ||
    report.snapshots.length > 0 ||
    report.errorLines.length > 0 ||
    report.modVersionHeader !== null ||
    report.findings.length > 0;

  const handleUploadFile = async (file: File) => {
    try {
      const text = await file.text();
      onChangeLog(text);
      onNotify(`Loaded ${file.name} (${text.split(/\r?\n/).length} lines)`);
    } catch {
      onNotify('Could not read that log file.');
    }
  };

  return (
    <main className="flex-1 overflow-y-auto bg-[#0b0e14]">
      <div className="mx-auto max-w-6xl space-y-8 px-6 py-8">
        {/* Intro & Input Header */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
                SMAPI Diagnostic Log Analyzer
              </h1>
              <p className="max-w-2xl text-sm text-slate-400">
                Inspect CrystalGlass v2.0.1 runtime telemetry captured when Debug Mode is enabled in
                GMCM or via <span className="font-mono text-slate-200">cg debug on</span>.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".txt,.log,text/plain"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleUploadFile(file);
                  e.currentTarget.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-md border border-slate-800 bg-[#121722] px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-700 hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Log File
              </button>
              {rawLog.trim().length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onChangeLog('');
                    onNotify('Cleared diagnostic log input');
                  }}
                  className="inline-flex items-center gap-2 rounded-md border border-slate-800 bg-[#121722] px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-slate-100 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear
                </button>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="smapi-log-input" className="sr-only">
              Paste SMAPI-latest.txt or CrystalGlass diagnostic lines
            </label>
            <textarea
              id="smapi-log-input"
              value={rawLog}
              onChange={(e) => onChangeLog(e.target.value)}
              rows={5}
              placeholder="Paste SMAPI-latest.txt content or [Diag][Init] / [Diag][Health] lines here..."
              className="w-full rounded-lg border border-slate-800 bg-[#0f131d] px-3.5 py-3 font-mono text-xs leading-relaxed text-slate-200 placeholder:text-slate-500 focus:border-teal-500/60 focus:outline-none"
            />
          </div>
        </section>

        {/* Empty State */}
        {!hasParsedData && (
          <section className="rounded-lg border border-slate-800 bg-[#101520] px-6 py-10 text-center">
            <h2 className="text-base font-semibold text-slate-100">No diagnostic snapshots yet</h2>
            <p className="mx-auto mt-2 max-w-xl text-sm text-slate-400">
              Enable <span className="font-medium text-slate-200">Diagnostics → Debug Mode</span> in
              GMCM (or run <span className="font-mono text-slate-200">cg debug on</span> in SMAPI),
              play for at least 15 seconds, then paste or upload your{' '}
              <span className="font-mono text-slate-200">SMAPI-latest.txt</span> log above.
            </p>
            <div className="mt-5 flex justify-center">
              <button
                type="button"
                onClick={() => {
                  onChangeLog(SAMPLE_DIAGNOSTIC_LOG);
                  onNotify('Loaded sample Android diagnostic log');
                }}
                className="rounded-md bg-teal-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-teal-500 whitespace-nowrap"
              >
                Load Sample Log
              </button>
            </div>
          </section>
        )}

        {/* Populated Analysis */}
        {hasParsedData && (
          <>
            {/* Environment Metadata Strip */}
            {(report.smapiHeader || report.modVersionHeader) && (
              <div className="flex flex-wrap items-center gap-2 border-y border-slate-800/90 py-3 text-xs text-slate-400">
                {report.modVersionHeader && (
                  <span className="font-medium text-slate-200">{report.modVersionHeader}</span>
                )}
                {report.modVersionHeader && report.smapiHeader && <span aria-hidden="true">·</span>}
                {report.smapiHeader && <span className="font-mono">{report.smapiHeader}</span>}
              </div>
            )}

            {/* KPI Summary Row */}
            {report.snapshots.length > 0 && (
              <section aria-label="Performance metrics summary">
                <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-slate-800 bg-slate-800 sm:grid-cols-3 lg:grid-cols-6">
                  {[
                    {
                      label: 'Avg Draw Time',
                      value: `${report.summary.avgDrawMs.toFixed(2)} ms`,
                      sub: `${report.summary.totalFrames} frames`,
                    },
                    {
                      label: 'Avg Headroom',
                      value: `${report.summary.avgRemMs >= 0 ? '+' : ''}${report.summary.avgRemMs.toFixed(2)} ms`,
                      sub: 'Per frame budget',
                    },
                    {
                      label: 'Frame Stalls',
                      value: String(report.summary.totalStalls),
                      sub: `${report.summary.totalPurges} mem purges`,
                    },
                    {
                      label: 'Peak Upload',
                      value: `${report.summary.maxUploadMs.toFixed(2)} ms`,
                      sub: 'Sync GPU upload',
                    },
                    {
                      label: 'Disk Cache Hit',
                      value: `${report.summary.latestDiskHitRatePct.toFixed(1)}%`,
                      sub: `${report.summary.totalDiskHits} hit / ${report.summary.totalDiskMisses} miss`,
                    },
                    {
                      label: 'Memory / Errors',
                      value: report.summary.latestVram,
                      sub: `Heap ${report.summary.latestHeap} · ${report.summary.totalErrors} err`,
                    },
                  ].map((item) => (
                    <div key={item.label} className="bg-[#101520] px-4 py-3.5">
                      <div className="text-xs text-slate-400">{item.label}</div>
                      <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-100">
                        {item.value}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                        {item.sub}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Health Findings */}
            {report.findings.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-sm font-semibold text-slate-200">Health Assessment</h2>
                <div className="divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-[#101520]">
                  {report.findings.map((finding, idx) => (
                    <div key={idx} className="flex items-start gap-3 px-4 py-3">
                      {finding.severity === 'ok' && (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                      )}
                      {finding.severity === 'warn' && (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                      )}
                      {finding.severity === 'error' && (
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                      )}
                      <div className="min-w-0 text-xs">
                        <div className="font-medium text-slate-100">
                          {finding.severity === 'ok'
                            ? 'Nominal · '
                            : finding.severity === 'warn'
                              ? 'Warning · '
                              : 'Error · '}
                          {finding.title}
                        </div>
                        <p className="mt-0.5 leading-relaxed text-slate-400">{finding.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Startup Configuration Table */}
            {report.init && (
              <section className="space-y-3">
                <h2 className="text-sm font-semibold text-slate-200">Startup Environment</h2>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg border border-slate-800 bg-[#101520] px-5 py-4 text-xs sm:grid-cols-4">
                  <div>
                    <dt className="text-slate-400">Platform &amp; Arch</dt>
                    <dd className="mt-0.5 font-mono text-slate-100">
                      {report.init.platform} · {report.init.arch}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Worker Pool</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-slate-100">
                      {report.init.workers} / {report.init.cores} cores
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Profile &amp; Scale</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-slate-100">
                      {report.init.profile} · {report.init.maxScale}× (OverScale{' '}
                      {report.init.overScale})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Disk Cache</dt>
                    <dd className="mt-0.5 font-mono text-slate-100">{report.init.fileCache}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Resident Cap</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-slate-100">
                      {report.init.residentMax}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Suspended Cap</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-slate-100">
                      {report.init.suspendedMax}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Ephemeral GC</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-slate-100">
                      {report.init.ephemeralGc}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Available Memory</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-slate-100">
                      {report.init.availMem}
                    </dd>
                  </div>
                </dl>
              </section>
            )}

            {/* Snapshot Timeline Table */}
            {report.snapshots.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-200">
                    Periodic Health Snapshots
                  </h2>
                  <span className="font-mono text-xs tabular-nums text-slate-400">
                    {report.snapshots.length} interval{report.snapshots.length === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-800 bg-[#101520]">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400">
                        <th className="px-4 py-2.5 font-medium">Time</th>
                        <th className="px-4 py-2.5 text-right font-medium">Frames</th>
                        <th className="px-4 py-2.5 text-right font-medium">Draw Avg</th>
                        <th className="px-4 py-2.5 text-right font-medium">Rem Avg</th>
                        <th className="px-4 py-2.5 text-right font-medium">Stalls</th>
                        <th className="px-4 py-2.5 text-right font-medium">Upload Max</th>
                        <th className="px-4 py-2.5 text-right font-medium">Disk Hit</th>
                        <th className="px-4 py-2.5 text-right font-medium">VRAM</th>
                        <th className="px-4 py-2.5 text-right font-medium">Errors</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                      {report.snapshots.map((snap, i) => (
                        <tr key={`${snap.timestamp}-${i}`} className="hover:bg-slate-800/35">
                          <td className="px-4 py-2.5 text-slate-300">{snap.timestamp}</td>
                          <td className="px-4 py-2.5 text-right text-slate-200">{snap.frames}</td>
                          <td className="px-4 py-2.5 text-right text-slate-200">
                            {snap.drawAvgMs.toFixed(2)} ms
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right ${
                              snap.remAvgMs < 0 ? 'text-amber-400' : 'text-emerald-400'
                            }`}
                          >
                            {snap.remAvgMs >= 0 ? '+' : ''}
                            {snap.remAvgMs.toFixed(2)} ms
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right ${
                              snap.stalls > 5 ? 'text-amber-400' : 'text-slate-300'
                            }`}
                          >
                            {snap.stalls}
                          </td>
                          <td className="px-4 py-2.5 text-right text-slate-300">
                            {snap.uploadMaxMs.toFixed(2)} ms
                          </td>
                          <td className="px-4 py-2.5 text-right text-slate-200">
                            {snap.diskHitRatePct.toFixed(1)}%
                          </td>
                          <td className="px-4 py-2.5 text-right text-slate-300">{snap.vram}</td>
                          <td
                            className={`px-4 py-2.5 text-right ${
                              snap.errors > 0 ? 'text-rose-400' : 'text-slate-400'
                            }`}
                          >
                            {snap.errors}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* Captured Error Lines */}
            {report.errorLines.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-sm font-semibold text-rose-400">Captured Errors</h2>
                <div className="divide-y divide-slate-800 rounded-lg border border-rose-500/30 bg-[#141016] font-mono text-xs">
                  {report.errorLines.map((err, i) => (
                    <div key={i} className="flex gap-3 px-4 py-2.5">
                      <span className="shrink-0 text-slate-500 tabular-nums">{err.timestamp}</span>
                      <span className="break-all text-rose-300">{err.message}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}
