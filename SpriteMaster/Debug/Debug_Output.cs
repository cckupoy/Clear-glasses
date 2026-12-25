using SpriteMaster.Extensions;
using SpriteMaster.Extensions.Reflection;
using StardewModdingAPI;
using System;
using System.Diagnostics;
using System.Reflection;
using System.Text;

namespace SpriteMaster;

internal static partial class Debug {
	[DebuggerStepThrough, DebuggerHidden]
	private static ConsoleColor GetColor(this LogLevel @this) {
		return @this switch {
			LogLevel.Debug => Color.Trace,
			LogLevel.Info => Color.Info,
			LogLevel.Warn => Color.Warning,
			LogLevel.Error => Color.Error,
			LogLevel.Alert => Color.Fatal,
			_ => ConsoleColor.White,
		};
	}

	[DebuggerStepThrough, DebuggerHidden]
	private static void DebugWrite(LogLevel level, string str) {
#if ANDROID
		DebugWriteStr(str, level);
#else
		ConsoleColor? originalColor = null;
		try {
			originalColor = Console.ForegroundColor;
			Console.ForegroundColor = level.GetColor();
		}
		catch {
			// Console color is not supported on all platforms/streams
		}
		try {
			DebugWriteStr(str, level);
		}
		finally {
			if (originalColor.HasValue) {
				try {
					Console.ForegroundColor = originalColor.Value;
				}
				catch {
					// ignored
				}
			}
		}
#endif
	}

	private static IMonitor? GetTemporaryMonitor() {
		object? sCoreInstance = null;

		if (ReflectionExt.GetTypeExt("StardewModdingAPI.Framework.SCore")?.GetStaticVariable("Instance") is not {} instanceInfo) {
			return null;
		}
		sCoreInstance = instanceInfo.GetValue(null);

		if (ReflectionExt.GetTypeExt("StardewModdingAPI.Framework.Logging.LogManager") is not {} logManagerType) {
			return null;
		}

		if (logManagerType.GetMethod(
			"GetMonitor",
			BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.FlattenHierarchy,
			null,
			new [] {typeof(string)},
			null
		) is not { } getMonitorInfo) {
			return null;
		}

		if (sCoreInstance is null || ReflectionExt.GetTypeExt("StardewModdingAPI.Framework.SCore")?.GetInstanceVariable("LogManager") is not {} logManagerInfo) {
			return null;
		}

		if (logManagerInfo.GetValue(sCoreInstance) is not {} logManager) {
			return null;
		};

		try {
			return getMonitorInfo.Invoke(logManager, new object[] { "ClearGlasses" }) as IMonitor;
		}
		catch {
			return null;
		}
	}

	private static volatile IMonitor? TemporaryMonitor = null;
#if ANDROID
	private static readonly System.Collections.Generic.List<(LogLevel Level, string Message)> EarlyLogs = new();
#endif
	//[DebuggerStepThrough, DebuggerHidden]
	private static void DebugWriteStr(string str, LogLevel level) {
		if (str.Contains("\n\n")) {
			using var builder = ObjectPoolExt.Take<StringBuilder>(builder => builder.Clear());

			builder.Value.EnsureCapacity(str.Length);

			char lastChar = '\0';
			foreach (var c in str)
			{
				if (c == '\n' && lastChar == '\n') {
					continue;
				}

				lastChar = c;
				builder.Value.Append(c);
			}

			str = builder.Value.ToString();
		}

		lock (IoLock) {
			if (SpriteMaster.Self?.Monitor is not {} monitor) {
				if (TemporaryMonitor is not { } tempMonitor) {
					tempMonitor = GetTemporaryMonitor();
					TemporaryMonitor = tempMonitor;
				}

				monitor = tempMonitor;
			}
			else {
				TemporaryMonitor = null;
#if ANDROID
				if (EarlyLogs.Count > 0) {
					foreach (var entry in EarlyLogs) {
						try {
							monitor.Log(entry.Message, entry.Level);
						}
						catch {
							// Swallow Exceptions
						}
					}
					EarlyLogs.Clear();
				}
#endif
			}

			try {
				if (monitor is not null) {
					monitor.Log(str, level);
					return;
				}
			}
			catch {
				// Swallow Exceptions
			}
#if ANDROID
			if (EarlyLogs.Count < 64) {
				EarlyLogs.Add((level, str));
			}
#endif
			try {
				Console.WriteLine(str);
			}
			catch {
				// Swallow Exceptions
			}
		}

	}
}
