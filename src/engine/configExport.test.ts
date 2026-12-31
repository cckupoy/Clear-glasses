import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  applyPerformanceProfile,
  resolveEffectiveProfile,
  toCrystalGlassToml,
} from './types';

test('resolveEffectiveProfile maps Auto by target platform', () => {
  assert.equal(resolveEffectiveProfile('Auto', 'Android'), 'Balanced');
  assert.equal(resolveEffectiveProfile('Auto', 'PC'), 'Quality');
  assert.equal(resolveEffectiveProfile('Performance', 'PC'), 'Performance');
});

test('applyPerformanceProfile updates scaling and disk cache limits', () => {
  const perf = applyPerformanceProfile(DEFAULT_CONFIG, 'Performance', 'Android');
  assert.equal(perf.scale, 3);
  assert.equal(perf.useColorEnhancement, false);
  assert.equal(perf.diskCache.maxSizeMiB, 256);

  const pcQuality = applyPerformanceProfile(DEFAULT_CONFIG, 'Auto', 'PC');
  assert.equal(pcQuality.scale, 6);
  assert.equal(pcQuality.overScale, 0.5);
  assert.equal(pcQuality.forceOverScaling, true);
  assert.equal(pcQuality.diskCache.maxSizeMiB, 1024);
});

test('toCrystalGlassToml emits valid CrystalGlass v2 sections and Debug Mode flag', () => {
  const cfg = { ...applyPerformanceProfile(DEFAULT_CONFIG, 'Quality', 'PC'), debugMode: true };
  const toml = toCrystalGlassToml(cfg);
  assert.ok(toml.includes('# CrystalGlass v2.0.1 by AetherWorks'));
  assert.ok(toml.includes('[Performance]\nProfile = "Quality"'));
  assert.ok(toml.includes('[Diagnostics]\n# Toggle ON'));
  assert.ok(toml.includes('Enabled = true'));
  assert.ok(toml.includes('[FileCache]\nEnabled = true\nMaxSize = 1073741824'));
});
