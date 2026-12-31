using SpriteMaster.Caching;
using SpriteMaster.Configuration;
using SpriteMaster.Extensions;
using SpriteMaster.Tasking;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Threading;

namespace SpriteMaster;

/// <summary>
/// Zero-overhead when disabled runtime diagnostics and health telemetry for CrystalGlass.
/// Toggle via GMCM ("Debug Mode"), config.toml ([Diagnostics] Enabled = true), or console ("cg debug on").
/// </summary>
internal static class ModDiagnostics {
	private static readonly Stopwatch ReportStopwatch = Stopwatch.StartNew();
	private static readonly TimeSpan ReportInterval = TimeSpan.FromSeconds(15);

	private static long TotalFrames = 0;
	private static long TotalDrawTicks = 0;
	private static long TotalRemainingTicks = 0;
	private static long RemainingSamples = 0;
	private static long FrameStalls = 0;

	private static long SpritesResampled = 0;
	private static long UploadCount = 0;
	private static long TotalUploadTicks = 0;
	private static long MaxUploadTicks = 0;
	private static long SuspendedCount = 0;
	private static long ResurrectedCount = 0;

	private static long DiskCacheHits = 0;
	private static long DiskCacheMisses = 0;
	private static long DiskCacheSaves = 0;
	private static long DiskCacheErrors = 0;

	private static long MemoryPurges = 0;
	private static long CapturedErrors = 0;
	private static long NonPotFallbacks = 0;
	private static volatile string? LastErrorSummary = null;

	internal static bool Enabled => Config.Diagnostics.Enabled;

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void RecordFrame(TimeSpan drawCpuTime, TimeSpan remainingTime) {
		if (!Enabled) {
			return;
		}

		Interlocked.Increment(ref TotalFrames);
		if (drawCpuTime > TimeSpan.Zero) {
			Interlocked.Add(ref TotalDrawTicks, drawCpuTime.Ticks);
		}
		Interlocked.Add(ref TotalRemainingTicks, remainingTime.Ticks);
		Interlocked.Increment(ref RemainingSamples);
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void RecordFrameStall() {
		if (Enabled) {
			Interlocked.Increment(ref FrameStalls);
		}
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void RecordSpriteResampled() {
		if (Enabled) {
			Interlocked.Increment(ref SpritesResampled);
		}
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void RecordTextureUpload(TimeSpan duration) {
		if (!Enabled) {
			return;
		}

		var ticks = Math.Max(0L, duration.Ticks);
		Interlocked.Increment(ref UploadCount);
		Interlocked.Add(ref TotalUploadTicks, ticks);

		long currentMax = Interlocked.Read(ref MaxUploadTicks);
		while (ticks > currentMax) {
			var prev = Interlocked.CompareExchange(ref MaxUploadTicks, ticks, currentMax);
			if (prev == currentMax) {
				break;
			}
			currentMax = prev;
		}
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void RecordSuspend() {
		if (Enabled) {
			Interlocked.Increment(ref SuspendedCount);
		}
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void RecordResurrect() {
		if (Enabled) {
			Interlocked.Increment(ref ResurrectedCount);
		}
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void RecordDiskCacheHit() {
		if (Enabled) {
			Interlocked.Increment(ref DiskCacheHits);
		}
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void RecordDiskCacheMiss() {
		if (Enabled) {
			Interlocked.Increment(ref DiskCacheMisses);
		}
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void RecordDiskCacheSave() {
		if (Enabled) {
			Interlocked.Increment(ref DiskCacheSaves);
		}
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void RecordDiskCacheError() {
		if (Enabled) {
			Interlocked.Increment(ref DiskCacheErrors);
		}
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void RecordMemoryPurge() {
		if (Enabled) {
			Interlocked.Increment(ref MemoryPurges);
		}
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void RecordNonPotFallback() {
		if (Enabled) {
			Interlocked.Increment(ref NonPotFallbacks);
		}
	}

	internal static void RecordError(string context, Exception? ex = null) {
		Interlocked.Increment(ref CapturedErrors);
		LastErrorSummary = ex is null ? context : $"{context}: {ex.GetType().Name}: {ex.Message}";
		if (Enabled) {
			Debug.Message($"[Diag][Error] {LastErrorSummary}", format: false);
		}
	}

	internal static void LogEvent(string message) {
		if (!Enabled) {
			return;
		}
		Debug.Message($"[Diag] {message}", format: false);
	}

	internal static void LogStartupSummary() {
		if (!Enabled) {
			return;
		}

		try {
			var memInfo = GC.GetGCMemoryInfo();
			Debug.Message(
				$"[Diag][Init] Platform={Runtime.Platform} Arch={RuntimeInformation.ProcessArchitecture} " +
				$"Cores={Environment.ProcessorCount} Workers={ThreadedTaskScheduler.Instance.ConcurrencyLevel} " +
				$"Profile={Config.Performance.Profile} Scaler={Config.Resample.Scaler} MaxScale={Config.Resample.MaxScale} " +
				$"OverScale={Config.Resample.OverScale:0.##} ForceOverScale={Config.Resample.ForceOverScaling} " +
				$"Text={Config.Resample.EnabledLargeText}/{Config.Resample.EnabledSmallText} DispatchCap={Config.Performance.MaxDispatchesPerFrame} " +
				$"BlockCompression={Config.Resample.BlockCompression.Enabled} " +
				$"FileCache={Config.FileCache.Enabled}({Config.FileCache.Compress}, Max={Config.FileCache.MaxSize.AsDataSize()}) " +
				$"CacheDir='{Config.LocalRoot}' " +
				$"ResidentMax={Config.ResidentCache.MaxSize.AsDataSize()} SuspendedMax={Config.SuspendedCache.MaxCacheSize.AsDataSize()} " +
				$"EphemeralGC={Config.Garbage.EphemeralCollectPeriod.TotalMilliseconds:0}ms " +
				$"AvailMem={memInfo.TotalAvailableMemoryBytes.AsDataSize()}",
				format: false
			);
		}
		catch (Exception ex) {
			Debug.Message($"[Diag][Init] Failed to build startup summary: {ex.Message}", format: false);
		}
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void Tick() {
		if (!Enabled) {
			return;
		}

		if (ReportStopwatch.Elapsed < ReportInterval) {
			return;
		}

		ReportStopwatch.Restart();
		EmitHealthSnapshot();
	}

	internal static void EmitHealthSnapshot() {
		if (!Enabled) {
			return;
		}

		try {
			var frames = Interlocked.Exchange(ref TotalFrames, 0);
			var drawTicks = Interlocked.Exchange(ref TotalDrawTicks, 0);
			var remTicks = Interlocked.Exchange(ref TotalRemainingTicks, 0);
			var remSamples = Interlocked.Exchange(ref RemainingSamples, 0);
			var stalls = Interlocked.Exchange(ref FrameStalls, 0);

			var resampled = Interlocked.Read(ref SpritesResampled);
			var uploads = Interlocked.Exchange(ref UploadCount, 0);
			var uploadTicks = Interlocked.Exchange(ref TotalUploadTicks, 0);
			var maxUploadTicks = Interlocked.Exchange(ref MaxUploadTicks, 0);
			var suspended = Interlocked.Read(ref SuspendedCount);
			var resurrected = Interlocked.Read(ref ResurrectedCount);

			var diskHits = Interlocked.Read(ref DiskCacheHits);
			var diskMisses = Interlocked.Read(ref DiskCacheMisses);
			var diskSaves = Interlocked.Read(ref DiskCacheSaves);
			var diskErrors = Interlocked.Read(ref DiskCacheErrors);

			var purges = Interlocked.Read(ref MemoryPurges);
			var errors = Interlocked.Read(ref CapturedErrors);
			var nonPot = Interlocked.Read(ref NonPotFallbacks);

			double avgDrawMs = frames > 0 ? ((double)drawTicks / frames) / TimeSpan.TicksPerMillisecond : 0.0;
			double avgRemMs = remSamples > 0 ? ((double)remTicks / remSamples) / TimeSpan.TicksPerMillisecond : 0.0;
			double avgUploadMs = uploads > 0 ? ((double)uploadTicks / uploads) / TimeSpan.TicksPerMillisecond : 0.0;
			double maxUploadMs = (double)maxUploadTicks / TimeSpan.TicksPerMillisecond;
			double diskHitRate = (diskHits + diskMisses) > 0 ? (100.0 * diskHits / (diskHits + diskMisses)) : 0.0;

			long managedBytes = GC.GetTotalMemory(false);
			long vramBytes = Interlocked.Read(ref ManagedSpriteInstance.TotalMemoryUsage);
			long residentBytes = ResidentCache.Size;
			long suspendedBytes = SuspendedSpriteCache.Size;

			var errorPart = errors > 0 && LastErrorSummary is not null
				? $" Errors={errors} LastErr='{LastErrorSummary}'"
				: $" Errors={errors}";

			Debug.Message(
				$"[Diag][Health] Frames={frames} DrawAvg={avgDrawMs:0.00}ms RemAvg={avgRemMs:0.00}ms Stalls={stalls} | " +
				$"Resampled={resampled} Uploads={uploads}(avg={avgUploadMs:0.00}ms max={maxUploadMs:0.00}ms) Susp={suspended} Resur={resurrected} | " +
				$"DiskCache=Hit:{diskHits}/Miss:{diskMisses}({diskHitRate:0.0}%) Save:{diskSaves} Err:{diskErrors} | " +
				$"Mem=Heap:{managedBytes.AsDataSize()} VRAM:{vramBytes.AsDataSize()} Res:{residentBytes.AsDataSize()} Susp:{suspendedBytes.AsDataSize()} Purges={purges} NonPOT={nonPot}{errorPart}",
				format: false
			);
		}
		catch (Exception ex) {
			Debug.Message($"[Diag][Health] Snapshot failed: {ex.Message}", format: false);
		}
	}

	internal static void SetEnabled(bool enabled) {
		if (enabled) {
			Config.Diagnostics.Enabled = true;
			Debug.Message("[Diag] Debug Mode ENABLED", format: false);
			LogStartupSummary();
		}
		else {
			Debug.Message("[Diag] Debug Mode DISABLED", format: false);
			Config.Diagnostics.Enabled = false;
		}
	}

	internal static void DumpNow() {
		bool prev = Config.Diagnostics.Enabled;
		Config.Diagnostics.Enabled = true;
		LogStartupSummary();
		EmitHealthSnapshot();
		Config.Diagnostics.Enabled = prev;
	}

	private static readonly Dictionary<string, ConsoleSupport.Command> CommandMap = new() {
		{ "help", new((_, _) => ConsoleSupport.InvokeHelp(CommandMap!), "Prints diagnostic command help") },
		{ "on", new((_, _) => SetEnabled(true), "Enable CrystalGlass diagnostic logging") },
		{ "off", new((_, _) => SetEnabled(false), "Disable CrystalGlass diagnostic logging") },
		{ "dump", new((_, _) => DumpNow(), "Immediately print a diagnostic health snapshot") },
	};

	[Command("diag", "Toggle or inspect CrystalGlass diagnostic telemetry (on/off/dump)")]
	public static void OnConsoleCommand(string command, Queue<string> arguments) {
		ConsoleSupport.Invoke(CommandMap, command, arguments);
	}
}
