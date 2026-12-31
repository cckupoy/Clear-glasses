import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSmapiDiagnostics, SAMPLE_DIAGNOSTIC_LOG } from './diagnosticsParser';

test('parseSmapiDiagnostics parses sample CrystalGlass v2.0.1 bracketed log completely', () => {
  const report = parseSmapiDiagnostics(SAMPLE_DIAGNOSTIC_LOG);
  assert.ok(report.smapiHeader?.includes('SMAPI 4.5.2.6'));
  assert.equal(report.modVersionHeader, 'CrystalGlass 2.0.1 (Android, Release, by AetherWorks)');
  assert.ok(report.init);
  if (!report.init) throw new Error('Expected init summary');
  assert.equal(report.init.timestamp, '19:22:06');
  assert.equal(report.init.platform, 'Android');
  assert.equal(report.init.cores, 8);
  assert.equal(report.init.workers, 4);
  assert.equal(report.init.residentMax, '64 MiB');
  assert.equal(report.init.suspendedMax, '128 MiB');
  assert.equal(report.init.availMem, '7.42 GiB');
  assert.equal(report.snapshots.length, 3);
  assert.equal(report.snapshots[0].timestamp, '19:22:21');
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

test('parseSmapiDiagnostics detects non-debug bracketed Android log and stale cache warnings', () => {
  const realSnippet = [
    '[16:17:54 INFO  SMAPI] SMAPI 4.5.2.6 - 1796150883 with Stardew Valley 1.6.15.3 build 26177 on Android Unix 36.0.0.0',
    '[16:17:57 INFO  CrystalGlass] CrystalGlass 2.0.0 (Android, Release, by AetherWorks)',
    "[16:17:59 WARN  CrystalGlass] [Fetch] Exception: IOException : Texture Cache File out of date '/data/user/0/abc.smapi.gameloader/files/StardewValley/Mods/CrystalGlass/TextureCache_0.15.0.31993/abc.cache'",
    "[16:18:00 WARN  CrystalGlass] [Fetch] Exception: IOException : Texture Cache File out of date '/data/user/0/abc.smapi.gameloader/files/StardewValley/Mods/CrystalGlass/TextureCache_0.15.0.31993/def.cache'",
  ].join('\n');

  const report = parseSmapiDiagnostics(realSnippet);
  assert.ok(report.smapiHeader?.includes('SMAPI 4.5.2.6'));
  assert.equal(report.modVersionHeader, 'CrystalGlass 2.0.0 (Android, Release, by AetherWorks)');
  assert.equal(report.summary.totalErrors, 0);
  assert.ok(report.findings.some((f) => f.severity === 'ok' && f.title.includes('Debug Mode OFF')));
  assert.ok(report.findings.some((f) => f.severity === 'warn' && f.title.includes('2 outdated disk cache warning')));
});

test('parseSmapiDiagnostics handles empty input gracefully', () => {
  const report = parseSmapiDiagnostics('');
  assert.equal(report.init, null);
  assert.equal(report.snapshots.length, 0);
  assert.equal(report.findings.length, 0);
});
