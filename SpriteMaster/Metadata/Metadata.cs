using SpriteMaster.Types;
using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Runtime.CompilerServices;
using System.Threading;

namespace SpriteMaster.Metadata;

internal static class Metadata {
	private struct CacheSlot {
		internal XTexture2D? Reference;
		internal Texture2DMeta? Metadata;
	}

	private const int InlineCacheSize = 8;

	[ThreadStatic]
	private static CacheSlot[]? ThreadCache;
	[ThreadStatic]
	private static int ThreadCacheGeneration;
	[ThreadStatic]
	private static int ThreadCacheCursor;

	private static int GlobalCacheGeneration;
	private static readonly object PurgeLock = new();

	private static readonly ConditionalWeakTable<XTexture2D, Texture2DMeta> Texture2DMetaTable = new();

	[MethodImpl(Runtime.MethodImpl.Inline)]
	private static CacheSlot[] GetThreadCache() {
		var cache = ThreadCache;
		int gen = Volatile.Read(ref GlobalCacheGeneration);
		if (cache is null) {
			cache = new CacheSlot[InlineCacheSize];
			ThreadCache = cache;
			ThreadCacheGeneration = gen;
			ThreadCacheCursor = 0;
		}
		else if (ThreadCacheGeneration != gen) {
			Array.Clear(cache, 0, cache.Length);
			ThreadCacheGeneration = gen;
			ThreadCacheCursor = 0;
		}
		return cache;
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	private static bool TryGetCached(XTexture2D @this, [NotNullWhen(true)] out Texture2DMeta? meta) {
		var cache = GetThreadCache();
		for (int i = 0; i < InlineCacheSize; ++i) {
			if (ReferenceEquals(cache[i].Reference, @this)) {
				meta = cache[i].Metadata;
				if (meta is not null) {
					return true;
				}
			}
		}

		meta = null;
		return false;
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	private static void UpdateCached(XTexture2D reference, Texture2DMeta meta) {
		var cache = GetThreadCache();
		int idx = ThreadCacheCursor;
		ThreadCacheCursor = (idx + 1) & (InlineCacheSize - 1);
		cache[idx].Reference = reference;
		cache[idx].Metadata = meta;
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static Texture2DMeta Meta(this XTexture2D @this) {
#if DEBUG
		if (@this is InternalTexture2D) {
			Debug.Break();
		}
#endif
		if (TryGetCached(@this, out var cachedMeta)) {
			return cachedMeta;
		}

		var newMeta = Texture2DMetaTable.GetValue(@this, static key => new Texture2DMeta(key));

		UpdateCached(@this, newMeta);

		return newMeta;
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static bool TryMeta(this XTexture2D @this, [NotNullWhen(true)] out Texture2DMeta? value) {
		if (TryGetCached(@this, out value)) {
			return true;
		}

		if (Texture2DMetaTable.TryGetValue(@this, out value)) {
			UpdateCached(@this, value);

			return true;
		}

		return false;
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void Purge(bool recache = false) {
		if (recache && SMConfig.ResidentCache.Enabled) {
			foreach (var p in Texture2DMetaTable) {
				p.Value.PushToCache();
			}
		}
		lock (PurgeLock) {
			Texture2DMetaTable.Clear();
			Interlocked.Increment(ref GlobalCacheGeneration);
		}
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static IReadOnlySet<String> Purge(IReadOnlySet<string> names, bool recache = false) {
		if (recache && SMConfig.ResidentCache.Enabled) {
			foreach (var p in Texture2DMetaTable) {
				if (names.Contains(p.Key.Name)) {
					p.Value.PushToCache();
				}
			}
		}
		ISet<string> purgedNames = new HashSet<string>();
		lock (PurgeLock) {
			foreach (var item in Texture2DMetaTable) {
				if (names.Contains(item.Key.Name)) {
					Texture2DMetaTable.Remove(item.Key);
					purgedNames.Add(item.Key.Name);
				}
			}
			Interlocked.Increment(ref GlobalCacheGeneration);
		}
		return (IReadOnlySet<string>)purgedNames;
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void FlushValidations() {
		lock (PurgeLock) {
			foreach (var p in Texture2DMetaTable) {
				p.Value.InFlightTasks.Clear();
				p.Value.Validation = null;
			}
			Interlocked.Increment(ref GlobalCacheGeneration);
		}
	}
}
