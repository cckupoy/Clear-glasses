using JetBrains.Annotations;
using SpriteMaster.Caching;
using SpriteMaster.Configuration;
using SpriteMaster.Extensions;
using System;
using System.Collections.Generic;
using System.Runtime;
using System.Runtime.CompilerServices;
using System.Threading;
using ThreadState = System.Threading.ThreadState;

namespace SpriteMaster.MemoryMonitor;

internal sealed class Monitor {
	private readonly Thread MemoryPressureThread;
	private readonly Thread GarbageCollectThread;
	private readonly object CollectLock = new();

	internal Monitor() {
		MemoryPressureThread = new Thread(MemoryPressureLoop) {
			Name = "Memory Pressure Thread",
			Priority = ThreadPriority.BelowNormal,
			IsBackground = true
		};

		GarbageCollectThread = new Thread(GarbageCheckLoop) {
			Name = "Garbage Collection Thread",
			Priority = ThreadPriority.BelowNormal,
			IsBackground = true
		};
	}

	internal void Start() {
		if (MemoryPressureThread.ThreadState == ThreadState.Unstarted) {
			MemoryPressureThread.Start();
		}
#if !ANDROID
		if (GarbageCollectThread.ThreadState == ThreadState.Unstarted) {
			GarbageCollectThread.Start();
		}
#endif
	}

	internal void TriggerGarbageCollection() {
		lock (CollectLock) {
			Garbage.Collect(compact: true, blocking: true, background: false);
		}
	}

	internal void TriggerPurge(bool hard, bool soft, bool collect) {
		lock (CollectLock) {
			if (collect) {
				Garbage.Collect(compact: false, blocking: false, background: true);
			}

			long usedMemory = GC.GetTotalMemory(false);
			if (hard) {
				Manager.HardPurge((ulong)usedMemory, 0UL);
			}
			else if (soft) {
				Manager.SoftPurge((ulong)usedMemory, 0UL);
			}

			if (collect) {
				Garbage.Collect(compact: true, blocking: true, background: false);
			}
		}
	}

	[System.Diagnostics.Contracts.Pure, MustUseReturnValue, MethodImpl(MethodImplOptions.AggressiveInlining | MethodImplOptions.AggressiveOptimization)]
	private static ulong ClampedWiden(long value) =>
		(ulong)Math.Max(0L, value);

	private volatile bool MemoryFailPointSupported = !Runtime.IsAndroid;

	private void MemoryPressureLoop() {
		int idleSleepMs = Runtime.IsAndroid ? 2000 : 1000;
		int purgeCooldownMs = Runtime.IsAndroid ? 15000 : 2500;
		for (; ; ) {
			if (DrawState.TriggerCollection && DrawState.TriggerCollection.Wait()) {
				continue;
			}

			ulong hardRequired = ClampedWiden(Interlocked.Read(ref Config.Garbage.RequiredFreeMemoryHard));
			ulong softRequired = ClampedWiden(Interlocked.Read(ref Config.Garbage.RequiredFreeMemorySoft));

			if (TryPurge<HardPurgeMethod>(hardRequired) || TryPurge<SoftPurgeMethod>(softRequired)) {
				ModDiagnostics.RecordMemoryPurge();
				DrawState.TriggerCollection.Set(true);
				Thread.Sleep(purgeCooldownMs);
			}
			else {
				Thread.Sleep(idleSleepMs);
			}
		}
	}

	private bool IsMemoryInsufficient(ulong target) {
		if (MemoryFailPointSupported) {
			ulong targetMegabytes = Math.Clamp(target / SizesExt<ulong>.MiB, 1, int.MaxValue);
			try {
				using var _ = new MemoryFailPoint((int)targetMegabytes);
				return false;
			}
			catch (InsufficientMemoryException) {
				return true;
			}
			catch (PlatformNotSupportedException) {
				MemoryFailPointSupported = false;
				ModDiagnostics.LogEvent("MemoryFailPoint not supported on this runtime; switched to GCMemoryInfo pressure monitor.");
			}
			catch {
				return false;
			}
		}

		try {
			var info = GC.GetGCMemoryInfo();
			if (info.TotalAvailableMemoryBytes <= 0 || info.HighMemoryLoadThresholdBytes <= 0) {
				return false;
			}
			// Only trigger purge if actual memory load is genuinely above high-pressure threshold
			// and estimated remaining headroom is below target.
			long available = info.TotalAvailableMemoryBytes;
			long load = info.MemoryLoadBytes;
			if (load <= 0) {
				return false;
			}
			long headroom = available - load;
			// On Mono Android, TotalAvailableMemoryBytes can report a small JVM/heap slice (e.g. ~169 MiB),
			// so cap the required headroom to at most 1/8 of reported available memory to avoid perpetual purge loops.
			long effectiveTarget = Runtime.IsAndroid ? Math.Min((long)target, available / 8) : (long)target;
			long pressureThreshold = Runtime.IsAndroid ? Math.Max(info.HighMemoryLoadThresholdBytes, (long)(available * 0.90)) : info.HighMemoryLoadThresholdBytes;
			return load >= pressureThreshold && headroom < effectiveTarget;
		}
		catch {
			return false;
		}
	}

	// This is a little wonky, but is done because .NET cannot really inline delegates but it _can_ if they're via a struct. Sorta.
	[MethodImpl(MethodImplOptions.NoInlining)]
	private bool TryPurge<TPurge>(ulong target, TPurge callback = default) where TPurge : struct, IPurgeMethod {
		lock (CollectLock) {
			if (!IsMemoryInsufficient(target)) {
				return false;
			}

			ulong usedMemory = Math.Max(target, ClampedWiden(GC.GetTotalMemory(false)));
			ulong newTarget = usedMemory - target;

			Debug.Warning($"Less than {target.AsDataSize(decimals: 0)} available for block allocation, purging");

			Garbage.Collect(compact: false, blocking: false, background: true);

			_ = callback.Invoke(usedMemory, newTarget);

#if !ANDROID
			Garbage.Collect(compact: true, blocking: true, background: false);
#endif

			return true;
		}
	}

	private interface IPurgeMethod {
		ulong Invoke(ulong current, ulong target);
	}

	private readonly struct HardPurgeMethod : IPurgeMethod {
		[MethodImpl(MethodImplOptions.AggressiveInlining)]
		public readonly ulong Invoke(ulong current, ulong target) {
			return Manager.HardPurge(current, target);
		}
	}

	private readonly struct SoftPurgeMethod : IPurgeMethod {
		[MethodImpl(MethodImplOptions.AggressiveInlining)]
		public readonly ulong Invoke(ulong current, ulong target) {
			return Manager.SoftPurge(current, target);
		}
	}

	private void GarbageCheckLoop() {
#if ANDROID
		return;
#else
		try {
			bool registered = false;
			while (true) {
				try {
					if (!registered) {
						// RegisterForFullGCNotification throws InvalidOperationException when concurrent GC / SustainedLowLatency is active.
						if (GCSettings.LatencyMode is GCLatencyMode.LowLatency or GCLatencyMode.SustainedLowLatency) {
							Thread.Sleep(5000);
							continue;
						}
						GC.RegisterForFullGCNotification(10, 10);
						registered = true;
					}

					var status = GC.WaitForFullGCApproach(2000);
					if (status != GCNotificationStatus.Succeeded) {
						if (status == GCNotificationStatus.NotApplicable) {
							registered = false;
							Thread.Sleep(5000);
						}
						continue;
					}

					if (Garbage.ManualCollection) {
						Thread.Sleep(128);
						continue;
					}

					if (DrawState.TriggerCollection && DrawState.TriggerCollection.Wait()) {
						continue;
					}

					lock (CollectLock) {
						ResidentCache.Purge();
					}
				}
				catch (PlatformNotSupportedException) {
					return;
				}
				catch (InvalidOperationException) {
					registered = false;
					Thread.Sleep(5000);
				}
				catch (ThreadInterruptedException) {
					break;
				}
				catch {
					registered = false;
					Thread.Sleep(2000);
				}
			}
		}
		catch {
			// Ignore Exceptions
		}
#endif
	}
}
