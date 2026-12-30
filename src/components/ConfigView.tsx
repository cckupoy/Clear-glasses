import { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toCrystalGlassToml, type ClearGlassesConfig } from '../engine/types';

interface ConfigViewProps {
  config: ClearGlassesConfig;
  onNotify: (msg: string) => void;
}

export function ConfigView({ config, onNotify }: ConfigViewProps) {
  const [copied, setCopied] = useState(false);
  const toml = useMemo(() => toCrystalGlassToml(config), [config]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(toml);
      setCopied(true);
      onNotify('Copied config.toml to clipboard');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Clipboard unavailable — use Download config.toml instead');
    }
  };

  return (
    <main className="flex-1 overflow-y-auto bg-[#0b0e14]">
      <div className="mx-auto max-w-6xl space-y-8 px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
              CrystalGlass Configuration &amp; Setup
            </h1>
            <p className="text-sm text-slate-400">
              CrystalGlass v2.0.0 · AetherWorks · Android &amp; PC · UniqueID{' '}
              <span className="font-mono text-slate-200">AetherWorks.CrystalGlass</span>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-2 rounded-md border border-slate-800 bg-[#121722] px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-700 hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied ? 'Copied' : 'Copy TOML'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Generated config.toml */}
          <section className="space-y-3 lg:col-span-7">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <h2 className="text-sm font-semibold text-slate-200">Generated config.toml</h2>
              <span className="font-mono">
                Profile: {config.performanceProfile} · Debug Mode: {config.debugMode ? 'ON' : 'OFF'}
              </span>
            </div>
            <pre
              data-testid="config-toml-output"
              className="overflow-x-auto rounded-lg border border-slate-800 bg-[#0f131d] p-4 font-mono text-xs leading-relaxed text-slate-200"
            >
              {toml}
            </pre>
          </section>

          {/* Installation & Console Reference */}
          <section className="space-y-6 lg:col-span-5">
            <div className="space-y-3 rounded-lg border border-slate-800 bg-[#101520] p-5">
              <h2 className="text-sm font-semibold text-slate-200">Installation Guide</h2>
              <ol className="space-y-2.5 text-xs leading-relaxed text-slate-300">
                <li>
                  <span className="font-mono text-teal-400">01.</span> Remove any previous{' '}
                  <span className="font-mono text-slate-100">Mods/ClearGlasses</span> folder so both
                  upscalers do not conflict.
                </li>
                <li>
                  <span className="font-mono text-teal-400">02.</span> Extract{' '}
                  <span className="font-mono text-slate-100">CrystalGlass-Android-2.0.0.zip</span>{' '}
                  (or PC build) into your SMAPI <span className="font-mono text-slate-100">Mods/</span>{' '}
                  directory.
                </li>
                <li>
                  <span className="font-mono text-teal-400">03.</span> Optional: place your
                  exported <span className="font-mono text-slate-100">config.toml</span> inside{' '}
                  <span className="font-mono text-slate-100">Mods/CrystalGlass/</span>, or adjust
                  settings in-game via GMCM.
                </li>
              </ol>
            </div>

            <div className="space-y-3 rounded-lg border border-slate-800 bg-[#101520] p-5">
              <h2 className="text-sm font-semibold text-slate-200">SMAPI Console Commands</h2>
              <div className="divide-y divide-slate-800/80 text-xs">
                {[
                  ['cg debug on', 'Enable 15s diagnostic snapshots in SMAPI logs'],
                  ['cg debug off', 'Disable diagnostic telemetry (zero overhead)'],
                  ['cg debug dump', 'Print immediate startup summary & health snapshot'],
                  ['cg all-stats', 'Dump loaded texture & cache size statistics'],
                  ['cg purge', 'Manually flush resident/suspended texture caches'],
                ].map(([cmd, desc]) => (
                  <div key={cmd} className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0">
                    <span className="font-mono font-medium text-teal-300">{cmd}</span>
                    <span className="text-slate-400">{desc}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
