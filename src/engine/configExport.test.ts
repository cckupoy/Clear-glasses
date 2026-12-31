import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  applyPerformanceProfile,
  resolveEffectiveProfile,
  toCrystalGlassToml,
} from './types';

test('resolveEffectiveProfile maps Auto by target platform', () => {
  assert.equal(resolveEffectiveProfile('Auto', 'Android'), 'Performance');
  assert.equal(resolveEffectiveProfile('Auto', 'PC'), 'Quality');
  assert.equal(resolveEffectiveProfile('Lite', 'Android'), 'Lite');
  assert.equal(resolveEffectiveProfile('Performance', 'PC'), 'Performance');
});

test('applyPerformanceProfile updates scaling, Lite mode, and disk cache limits', () => {
  const lite = applyPerformanceProfile(DEFAULT_CONFIG, 'Lite', 'Android');
  assert.equal(lite.scaler, 'EPX');
  assert.equal(lite.scale, 2);
  assert.equal(lite.useColorEnhancement, false);
  assert.equal(lite.filters.enabled, false);
  assert.equal(lite.diskCache.maxSizeMiB, 256);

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

test('toCrystalGlassToml emits valid CrystalGlass v2.1.0 sections and Lite settings', () => {
  const cfg = { ...applyPerformanceProfile(DEFAULT_CONFIG, 'Lite', 'Android'), debugMode: true };
  const toml = toCrystalGlassToml(cfg);
  assert.ok(toml.includes('# CrystalGlass v2.1.0 by AetherWorks'));
  assert.ok(toml.includes('[Performance]\nProfile = "Lite"'));
  assert.ok(toml.includes('Compress = "None"'));
  assert.ok(toml.includes('EnabledLargeText = false'));
  assert.ok(toml.includes('EnabledSmallText = false'));
  assert.ok(toml.includes('[Diagnostics]\n# Toggle ON'));
  assert.ok(toml.includes('Enabled = true'));
  assert.ok(toml.includes('[FileCache]\nEnabled = true\nMaxSize = 268435456'));
});
