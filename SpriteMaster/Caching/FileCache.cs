using CommunityToolkit.HighPerformance;
using SpriteMaster.Configuration;
using SpriteMaster.Extensions;
using SpriteMaster.Hashing;
using SpriteMaster.Resample;
using SpriteMaster.Tasking;
using SpriteMaster.Types;
using SpriteMaster.Types.Spans;
using System;
using System.Collections.Concurrent;
using System.Diagnostics.CodeAnalysis;
using System.IO;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security;
using System.Threading;
using System.Threading.Tasks;

namespace SpriteMaster.Caching;

internal static class FileCache {
	private const string TextureCacheName = "TextureCache";
	private const string JunctionCacheName = $"{TextureCacheName}_Current";
	private static readonly Version AssemblyVersion = typeof(Resampler).Assembly.GetName().Version ?? new Version(2, 1, 0, 0);
	private static readonly Version RuntimeVersion = typeof(Runtime).Assembly.GetName().Version ?? new Version(2, 1, 0, 0);
	private static ulong HashVersionDeterministic(Version version) => HashUtility.Combine(
		unchecked((ulong)(uint)version.Major),
		unchecked((ulong)(uint)version.Minor),
		unchecked((ulong)(uint)version.Build),
		unchecked((ulong)(uint)version.Revision)
	);
	private static readonly ulong AssemblyHash = HashUtility.Combine(
		HashVersionDeterministic(AssemblyVersion),
		HashVersionDeterministic(RuntimeVersion)
	);
	private static readonly string CacheName = $"{TextureCacheName}_{AssemblyVersion}";
	private static string LocalDataPath = Path.Combine(Config.LocalRoot, CacheName);
	private static string DumpPath = Path.Combine(LocalDataPath, "dump");

	private static bool SystemCompression = false;

	private static readonly ThreadedTaskScheduler TaskScheduler = new(
		concurrencyLevel: Runtime.IsAndroid ? 1 : 2,
		threadNameFunction: index => $"FileCache IO Thread #{index}",
		threadPriority: ThreadPriority.BelowNormal
	);
	private static readonly TaskFactory TaskFactory = new(TaskScheduler);
	internal static readonly ManualCondition Initialized = new(false);
	internal static readonly ReaderWriterLockSlim CurrentTaskLock = new(LockRecursionPolicy.SupportsRecursion);

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static string GetPath(params string[] path) => Path.Combine(LocalDataPath, Path.Combine(path));

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static string GetDumpPath(params string[] path) => Path.Combine(DumpPath, Path.Combine(path)).Replace('=', '_');

	[DoesNotReturn]
	[MethodImpl(MethodImplOptions.NoInlining)]
	private static void ThrowCorruptCacheFileException(string path, string message) =>
		throw new IOException($"Cache File '{path}' is corrupted: {message}");

	[DoesNotReturn]
	[MethodImpl(MethodImplOptions.NoInlining)]
	private static T ThrowCorruptCacheFileException<T>(string path, string message) =>
		throw new IOException($"Cache File '{path}' is corrupted: {message}");

	[StructLayout(LayoutKind.Sequential, Pack = 1, CharSet = CharSet.Unicode)]
	private struct CacheHeader {
		private readonly ulong Assembly = AssemblyHash;
		private readonly ulong ConfigHash = Serialize.ResampleConfigHash;
		internal ulong DataHash = default;
		internal Vector2I Size = default;
		internal PaddingQuad Padding = default;
		internal Vector2I BlockPadding = default;
		internal TextureFormat Format = default;
		[MarshalAs(UnmanagedType.U4)]
		internal Compression.Algorithm Algorithm = default;
		internal uint Scale = default;
		internal uint UncompressedDataLength = default;
		internal uint DataLength = default;
		internal Scaler Scaler = Scaler.None;
		internal Vector2B Wrapped = default;
		internal bool Gradient = false;

		public CacheHeader() { }

		[MethodImpl(Runtime.MethodImpl.Inline)]
		internal static CacheHeader Read(string path, BinaryReader reader) {
			CacheHeader newHeader = new();
			var newHeaderSpan = MemoryMarshal.CreateSpan(ref newHeader, 1).Cast<CacheHeader, byte>();
			var readBytes = reader.Read(newHeaderSpan);
			if (readBytes != newHeaderSpan.Length) {
				ThrowCorruptCacheFileException(path, "header size mismatch");
			}

			return newHeader;
		}

		[MethodImpl(Runtime.MethodImpl.Inline)]
		internal void Write(BinaryWriter writer) {
			var headerSpan = MemoryMarshal.CreateSpan(ref this, 1).Cast<CacheHeader, byte>();

			writer.Write(headerSpan);
		}

		internal enum ValidationResult {
			Valid = 0,
			OutOfDate = 1,
			InvalidFormat = 2
		}

		[MethodImpl(Runtime.MethodImpl.Inline)]
		internal ValidationResult Validate() {
			if (Assembly != AssemblyHash || ConfigHash != Serialize.ResampleConfigHash) {
				return ValidationResult.OutOfDate;
			}

			if (Format == TextureFormat.None) {
				return ValidationResult.InvalidFormat;
			}

			return ValidationResult.Valid;
		}
	}

	private enum SaveState {
		Saving = 0,
		Saved = 1
	}

	private sealed class Profiler {
		private readonly object Lock = new();
		private ulong FetchCount = 0UL;
		private ulong SumFetchTime = 0UL;
		private ulong StoreCount = 0UL;
		private ulong SumStoreTime = 0UL;

		internal ulong MeanFetchTime {
			get {
				lock (Lock) {
					return SumFetchTime / FetchCount;
				}
			}
		}

		internal ulong MeanStoreTime {
			get {
				lock (Lock) {
					return SumStoreTime / StoreCount;
				}
			}
		}

		internal ulong AddFetchTime(ulong time) {
			lock (Lock) {
				++FetchCount;
				SumFetchTime += time;
				return SumFetchTime / FetchCount;
			}
		}

		internal ulong AddStoreTime(ulong time) {
			lock (Lock) {
				++StoreCount;
				SumStoreTime += time;
				return SumStoreTime / StoreCount;
			}
		}
	}
	private static readonly Profiler CacheProfiler = Config.FileCache.Profile && Config.FileCache.Enabled ? new() : null!;

	private static readonly ConcurrentDictionary<string, SaveState> SavingMap = new();
	private static long ApproximateCacheBytes = 0L;
	private static int SavesSincePruneCheck = 0;

	internal static bool Fetch(
		string path,
		out uint scale,
		out Vector2I size,
		out TextureFormat format,
		out Vector2B wrapped,
		out PaddingQuad padding,
		out Vector2I blockPadding,
		out IScalerInfo? scalerInfo,
		out bool gradient,
		out byte[]? data
	) {
		scale = 0;
		size = Vector2I.Zero;
		format = TextureFormat.Color;
		wrapped = Vector2B.False;
		padding = PaddingQuad.Zero;
		blockPadding = Vector2I.Zero;
		scalerInfo = null;
		gradient = false;
		data = null;

		try {
			CurrentTaskLock.EnterReadLock();

			if (!Config.FileCache.Enabled || !File.Exists(path)) {
				return false;
			}

			int retries = Config.FileCache.LockRetries;

			while (retries-- > 0) {
				if (SavingMap.TryGetValue(path, out var state) && state != SaveState.Saved) {
					Thread.Sleep(Config.FileCache.LockSleepMilliseconds);
					continue;
				}

				// https://stackoverflow.com/questions/1304/how-to-check-for-file-lock
				static bool WasLocked(IOException ex) {
					var errorCode = Marshal.GetHRForException(ex) & (1 << 16) - 1;
					return errorCode is (32 or 33);
				}

				try {
					long startTime = Config.FileCache.Profile ? DateTime.Now.Ticks : 0L;

					Scaler scaler = Scaler.None;
					bool staleEntry = false;
					using (var reader = new BinaryReader(new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))) {
						var header = CacheHeader.Read(path, reader);
						var validation = header.Validate();
						if (validation == CacheHeader.ValidationResult.OutOfDate) {
							staleEntry = true;
						}
						else if (validation == CacheHeader.ValidationResult.InvalidFormat) {
							return ThrowCorruptCacheFileException<bool>(path, "illegal texture format");
						}
						else {
							scale = header.Scale;
							size = header.Size;
							format = header.Format;
							wrapped = header.Wrapped;
							padding = header.Padding;
							blockPadding = header.BlockPadding;
							scaler = header.Scaler;
							gradient = header.Gradient;
							var uncompressedDataLength = header.UncompressedDataLength;
							var dataLength = header.DataLength;

							if (uncompressedDataLength != format.SizeBytes(size)) {
								return ThrowCorruptCacheFileException<bool>(path, "size mismatch");
							}

							var dataHash = header.DataHash;

							var rawData = reader.ReadBytes((int)dataLength);

							if (rawData.Hash() != dataHash) {
								return ThrowCorruptCacheFileException<bool>(path, "hash mismatch");
							}

							try {
								data = rawData.Decompress((int)uncompressedDataLength, header.Algorithm);
							}
							catch (Exception) {
								return ThrowCorruptCacheFileException<bool>(path, "decompression error");
							}

							if (data.Length != uncompressedDataLength) {
								return ThrowCorruptCacheFileException<bool>(path, "decompressed size mismatch");
							}
						}
					}

					if (staleEntry) {
						try { File.Delete(path); }
						catch { /* ignored */ }
						return false;
					}

					if (Config.FileCache.Profile) {
						var meanTicks = CacheProfiler?.AddFetchTime((ulong)(DateTime.Now.Ticks - startTime));
						Debug.Info($"Mean Time Per Fetch: {(double)meanTicks / TimeSpan.TicksPerMillisecond} ms");
					}

					scalerInfo = Resample.Scalers.IScaler.GetScalerInfo(scaler);

					return true;
				}
				catch (Exception ex) {
					switch (ex) {
						case IOException iox when !WasLocked(iox):
						default:
							ex.PrintWarning();
							try { File.Delete(path); }
							catch {
								// ignored
							}

							return false;
						case IOException iox when WasLocked(iox):
							Debug.Trace($"File was locked when trying to load cache file '{path}': {ex} - {ex.Message} [{retries} retries]");
							Thread.Sleep(Config.FileCache.LockSleepMilliseconds);
							break;
					}
				}
			}
			return false;
		}
		finally {
			CurrentTaskLock.ExitReadLock();
		}
	}

	private static void WriteCacheFile(
		string path,
		uint scale,
		Vector2I size,
		TextureFormat format,
		Vector2B wrapped,
		PaddingQuad padding,
		Vector2I blockPadding,
		IScalerInfo? scalerInfo,
		bool gradient,
		ReadOnlySpan<byte> data
	) {
		bool failure = false;
		var tempPath = $"{path}.tmp";
		long writtenBytes = 0;
		try {
			long startTime = Config.FileCache.Profile ? DateTime.Now.Ticks : 0L;

			using (var writer = new BinaryWriter(new FileStream(tempPath, FileMode.Create, FileAccess.Write, FileShare.None))) {
				if (!writer.BaseStream.CanWrite) {
					failure = true;
					return;
				}

				var algorithm = SystemCompression && !Config.FileCache.ForceCompress ? Compression.Algorithm.None : Config.FileCache.Compress;

				ReadOnlySpan<byte> payload;
				if (algorithm == Compression.Algorithm.None) {
					payload = data;
				}
				else {
					var compressed = data.Compress<byte>(algorithm);
					if (compressed.Length >= data.Length) {
						payload = data;
						algorithm = Compression.Algorithm.None;
					}
					else {
						payload = compressed;
					}
				}

				new CacheHeader() {
					Algorithm = algorithm,
					Scale = scale,
					Size = size,
					Format = format,
					Wrapped = wrapped,
					Padding = padding,
					BlockPadding = blockPadding,
					UncompressedDataLength = (uint)data.Length,
					DataLength = (uint)payload.Length,
					DataHash = payload.Hash(),
					Scaler = scalerInfo?.Scaler ?? Scaler.None,
					Gradient = gradient
				}.Write(writer);

				writer.Write(payload);
				writtenBytes = writer.BaseStream.Length;

				if (Config.FileCache.Profile) {
					writer.Flush();
				}
			}

			File.Move(tempPath, path, overwrite: true);
			ModDiagnostics.RecordDiskCacheSave();

			if (writtenBytes > 0) {
				long total = Interlocked.Add(ref ApproximateCacheBytes, writtenBytes);
				long maxBytes = Config.FileCache.MaxSize;
				if (maxBytes > 0 && total > maxBytes && Interlocked.Increment(ref SavesSincePruneCheck) >= 32) {
					Interlocked.Exchange(ref SavesSincePruneCheck, 0);
					PruneOversizedCache();
				}
			}

			if (Config.FileCache.Profile) {
				var meanTicks = CacheProfiler?.AddStoreTime((ulong)(DateTime.Now.Ticks - startTime));
				Debug.Info($"Mean Time Per Store: {(double)meanTicks / TimeSpan.TicksPerMillisecond} ms");
			}
		}
		catch (IOException ex) {
			Debug.Trace($"Failed to write texture cache file '{path}': {ex.Message}");
			ModDiagnostics.RecordDiskCacheError();
			failure = true;
		}
		catch (Exception ex) {
			Debug.Warning($"Internal Error writing texture cache file '{path}': {ex} - {ex.Message}");
			ModDiagnostics.RecordDiskCacheError();
			failure = true;
		}
		finally {
			if (failure) {
				try { File.Delete(tempPath); } catch { /* ignored */ }
				try { File.Delete(path); } catch { /* ignored */ }
			}
			// Always remove path from SavingMap once complete so entries don't accumulate unboundedly in memory.
			SavingMap.TryRemove(path, out _);
		}
	}

	internal static bool Save(
		string path,
		uint scale,
		Vector2I size,
		TextureFormat format,
		Vector2B wrapped,
		PaddingQuad padding,
		Vector2I blockPadding,
		IScalerInfo? scalerInfo,
		bool gradient,
		ReadOnlyPinnedSpan<byte> data
	) {
		if (!Config.FileCache.Enabled) {
			return true;
		}
		CurrentTaskLock.EnterReadLock();
		try {
			if (!SavingMap.TryAdd(path, SaveState.Saving)) {
				return false;
			}

			TaskFactory.StartNew(obj => {
				CurrentTaskLock.EnterReadLock();
				try {
					var span = ((ReadOnlyPinnedSpan<byte>.FixedSpan)obj!).AsSpan;
					WriteCacheFile(path, scale, size, format, wrapped, padding, blockPadding, scalerInfo, gradient, span);
				}
				finally {
					CurrentTaskLock.ExitReadLock();
				}
			}, data.Fixed);
			return true;
		}
		finally {
			CurrentTaskLock.ExitReadLock();
		}
	}

	internal static bool Save(
		string path,
		uint scale,
		Vector2I size,
		TextureFormat format,
		Vector2B wrapped,
		PaddingQuad padding,
		Vector2I blockPadding,
		IScalerInfo? scalerInfo,
		bool gradient,
		byte[] data,
		int dataLength
	) {
		if (!Config.FileCache.Enabled) {
			return true;
		}
		CurrentTaskLock.EnterReadLock();
		try {
			if (!SavingMap.TryAdd(path, SaveState.Saving)) {
				return false;
			}

			TaskFactory.StartNew(() => {
				CurrentTaskLock.EnterReadLock();
				try {
					WriteCacheFile(path, scale, size, format, wrapped, padding, blockPadding, scalerInfo, gradient, data.AsSpan(0, dataLength));
				}
				finally {
					CurrentTaskLock.ExitReadLock();
				}
			});
			return true;
		}
		finally {
			CurrentTaskLock.ExitReadLock();
		}
	}

	internal static void Purge(bool reset = false) {
		var configState = Config.FileCache.Enabled;
		Config.FileCache.Enabled = false;
		CurrentTaskLock.EnterWriteLock();
		try {
			// TODO : This isn't perfect as there's a race condition for when tasks are _just_ started.

			SavingMap.Clear();
			DeleteCaches(null);
			BuildCache();

		}
		finally {
			CurrentTaskLock.ExitWriteLock();
			Config.FileCache.Enabled = configState;
		}
	}

	private enum LinkType {
		File = 0,
		Directory = 1
	}

	[DllImport("kernel32.dll")]
	private static extern bool CreateSymbolicLink(string link, string target, LinkType type);

	[MethodImpl(Runtime.MethodImpl.Inline)]
	private static bool IsSymbolic(string path) => new FileInfo(path).Attributes.HasFlag(FileAttributes.ReparsePoint);

	private static void DeleteCaches(string? retain) {
		try {
			foreach (var root in new[] { Config.LocalRoot }) {
				var directories = Directory.EnumerateDirectories(root);
				foreach (var directory in directories) {
					try {
						if (!Directory.Exists(directory)) {
							continue;
						}
						if (IsSymbolic(directory)) {
							continue;
						}
						var endPath = Path.GetFileName(directory);
						if (Config.FileCache.Purge || (endPath != retain && endPath != JunctionCacheName)) {
							// If it doesn't match, it's outdated and should be deleted.
							Directory.Delete(directory, true);
						}
					}
					catch { /* Ignore failures */ }
				}
			}
		}
		catch { /* Ignore failures */ }
	}

	private static void BuildCache() {
		LocalDataPath = Path.Combine(Config.LocalRoot, CacheName);
		DumpPath = Path.Combine(LocalDataPath, "dump");
		if (Config.FileCache.Enabled) {
			try {
				// Create the directory path
				Directory.CreateDirectory(LocalDataPath);
			}
			catch (Exception ex) {
				ex.PrintWarning();
			}
			try {
				if (Runtime.IsWindows) {
					// Use System compression if it is preferred and no other compression algorithm is supported for some reason.
					// https://stackoverflow.com/questions/624125/compress-a-folder-using-ntfs-compression-in-net
					if (Config.FileCache.PreferSystemCompression || (int)Config.FileCache.Compress <= (int)Compression.Algorithm.Deflate) {
						SystemCompression = DirectoryExt.CompressDirectory(LocalDataPath);
					}
				}
			}
			catch (Exception ex) {
				ex.PrintWarning();
			}
		}

		try {
			Directory.CreateDirectory(LocalDataPath);
			if (Config.Debug.Sprite.DumpReference || Config.Debug.Sprite.DumpResample) {
				Directory.CreateDirectory(DumpPath);
			}
		}
		catch (Exception ex) {
			ex.PrintWarning();
		}

		// Set up a symbolic link to aid in debugging (Windows only).
		if (Runtime.IsWindows) {
			try {
				Directory.Delete(Path.Combine(Config.LocalRoot, JunctionCacheName), false);
			}
			catch { /* Ignore failure */ }
			try {
				CreateSymbolicLink(
					link: Path.Combine(Config.LocalRoot, JunctionCacheName),
					target: Path.Combine(LocalDataPath),
					type: LinkType.Directory
				);
			}
			catch { /* Ignore failure */ }
		}

		PruneOversizedCache(cleanTempFiles: true);
	}

	private static int IsPruning = 0;

	private static void PruneOversizedCache(bool cleanTempFiles = false) {
		var maxBytes = Config.FileCache.MaxSize;
		if (!Config.FileCache.Enabled || maxBytes <= 0 || !Directory.Exists(LocalDataPath)) {
			return;
		}

		if (Interlocked.CompareExchange(ref IsPruning, 1, 0) != 0) {
			return;
		}

		try {
			var files = new System.Collections.Generic.List<(string Path, long Length, DateTime LastAccess)>();
			long totalBytes = 0;

			foreach (var filePath in Directory.EnumerateFiles(LocalDataPath)) {
				try {
					if (filePath.EndsWith(".tmp", StringComparison.OrdinalIgnoreCase)) {
						if (cleanTempFiles) {
							File.Delete(filePath);
						}
						continue;
					}
					var info = new FileInfo(filePath);
					totalBytes += info.Length;
					files.Add((filePath, info.Length, info.LastAccessTimeUtc));
				}
				catch { /* ignore */ }
			}

			if (totalBytes <= maxBytes) {
				Interlocked.Exchange(ref ApproximateCacheBytes, totalBytes);
				return;
			}

			files.Sort((a, b) => a.LastAccess.CompareTo(b.LastAccess));
			long targetBytes = (long)(maxBytes * 0.8);
			int prunedCount = 0;
			foreach (var entry in files) {
				if (totalBytes <= targetBytes) {
					break;
				}
				if (SavingMap.ContainsKey(entry.Path)) {
					continue;
				}
				try {
					File.Delete(entry.Path);
					totalBytes -= entry.Length;
					++prunedCount;
				}
				catch { /* ignore */ }
			}

			Interlocked.Exchange(ref ApproximateCacheBytes, Math.Max(0L, totalBytes));

			if (prunedCount > 0) {
				ModDiagnostics.LogEvent($"Pruned {prunedCount} old disk cache files (remaining: {totalBytes.AsDataSize()})");
			}
		}
		catch { /* ignore */ }
		finally {
			Interlocked.Exchange(ref IsPruning, 0);
		}
	}

	static FileCache() {
		try {
			Config.FileCache.Compress = Compression.GetPreferredAlgorithm(Config.FileCache.Compress);

			// Delete any old caches.
			DeleteCaches(CacheName);

			BuildCache();
		}
		finally {
			Initialized.Set();
		}
	}
}
