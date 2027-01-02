using System;
using System.Runtime.CompilerServices;
using System.Threading;

namespace SpriteMaster;

internal sealed class TexelTimer {
	// Exponential Moving Average smoothing factor: adapts quickly to Android thermal/CPU frequency changes
	// without suffering from long-session integer overflow.
	private const double Alpha = 0.15;
	private long TicksPerUnitBits = 0; // IEEE-754 double stored as Int64 bits for lock-free atomic reads

	internal void Reset() {
		Volatile.Write(ref TicksPerUnitBits, 0);
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal void Add(int units, TimeSpan duration) {
		if (units <= 0 || duration <= TimeSpan.Zero) {
			return;
		}

		double sample = (double)duration.Ticks / units;
		if (!double.IsFinite(sample) || sample <= 0.0) {
			return;
		}

		while (true) {
			long prevBits = Volatile.Read(ref TicksPerUnitBits);
			double prev = BitConverter.Int64BitsToDouble(prevBits);
			double next = prevBits == 0 ? sample : (prev * (1.0 - Alpha)) + (sample * Alpha);
			long nextBits = BitConverter.DoubleToInt64Bits(next);
			if (Interlocked.CompareExchange(ref TicksPerUnitBits, nextBits, prevBits) == prevBits) {
				break;
			}
		}
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal void Add(TextureAction action, TimeSpan duration) => Add(action.Size, duration);

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal TimeSpan Estimate(int units) {
		if (units <= 0) {
			return TimeSpan.Zero;
		}

		long bits = Volatile.Read(ref TicksPerUnitBits);
		if (bits == 0) {
			return TimeSpan.Zero;
		}

		double ticksPerUnit = BitConverter.Int64BitsToDouble(bits);
		double estimatedTicks = ticksPerUnit * units;
		if (!double.IsFinite(estimatedTicks) || estimatedTicks <= 0.0) {
			return TimeSpan.Zero;
		}

		if (estimatedTicks >= TimeSpan.TicksPerSecond * 10.0) {
			return TimeSpan.FromSeconds(10.0);
		}

		return TimeSpan.FromTicks((long)estimatedTicks);
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal TimeSpan Estimate(TextureAction action) => Estimate(action.Size);
}
