import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSmapiDiagnostics, SAMPLE_DIAGNOSTIC_LOG } from './diagnosticsParser';

test('parseSmapiDiagnostics parses sample CrystalGlass v2 log completely', () => {
  const report = parseSmapiDiagnostics(SAMPLE_DIAGNOSTIC_LOG);
  assert.ok(report.smapiHeader?.includes('SMAPI v4.3.2.5'));
  assert.equal(report.modVersionHeader, 'CrystalGlass 2.0.0 (AetherWorks) [Android ARM64]');
  assert.ok(report.init);
  if (!report.init) throw new Error('Expected init summary');
  assert.equal(report.init.platform, 'Android');
  assert.equal(report.init.cores, 8);
  assert.equal(report.init.workers, 4);
  assert.equal(report.init.residentMax, '64 MiB');
  assert.equal(report.init.suspendedMax, '128 MiB');
  assert.equal(report.init.availMem, '7.42 GiB');
  assert.equal(report.snapshots.length, 3);
  assert.equal(report.summary.totalFrames, 884 + 898 + 900);
  assert.equal(report.summary.totalStalls, 1);
  assert.equal(report.summary.totalErrors, 0);
  assert.equal(report.summary.latestDiskHitRatePct, 77.2);
  assert.equal(report.summary.latestHeap, '96.8 MiB');
  assert.equal(report.summary.latestVram, '35.2 MiB');
  assert.ok(report.findings.some((f) => f.severity === 'ok' && f.title === 'Frame budget nominal'));
});

test('parseSmapiDiagnostics flags frame stalls and captured errors', () => {
  const badLog = [
    "12:00:00 INFO CrystalGlass [Diag][Error] ReadTextureDataAndroid(LooseSprites/Cursors): InvalidOperationException: Non-POT",
    "12:00:15 INFO CrystalGlass [Diag][Health] Frames=400 DrawAvg=21.40ms RemAvg=-4.73ms Stalls=42 | Resampled=12 Uploads=12(avg=9.50ms max=32.10ms) Susp=2 Resur=0 | DiskCache=Hit:2/Miss:10(16.7%) Save:10 Err:0 | Mem=Heap:180 MiB VRAM:58 MiB Res:40 MiB Susp:10 MiB Purges=2 NonPOT=4 Errors=1 LastErr='ReadTextureDataAndroid: Non-POT'",
  ].join('\n');

  const report = parseSmapiDiagnostics(badLog);
  assert.equal(report.summary.totalStalls, 42);
  assert.equal(report.summary.totalErrors, 1);
  assert.equal(report.summary.totalPurges, 2);
  assert.ok(report.findings.some((f) => f.severity === 'warn' && f.title === 'Frame budget pressure detected'));
  assert.ok(report.findings.some((f) => f.severity === 'warn' && f.title === 'Texture upload spike observed'));
  assert.ok(report.findings.some((f) => f.severity === 'warn' && f.title === 'Memory pressure purges triggered'));
  assert.ok(report.findings.some((f) => f.severity === 'error' && f.title.includes('1 error')));
});

test('parseSmapiDiagnostics handles empty input gracefully', () => {
  const report = parseSmapiDiagnostics('');
  assert.equal(report.init, null);
  assert.equal(report.snapshots.length, 0);
  assert.equal(report.findings.length, 0);
});
