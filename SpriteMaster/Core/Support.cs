using SpriteMaster.Configuration;
using SpriteMaster.Extensions;
using SpriteMaster.Metadata;
using SpriteMaster.Types;
using System;
using System.Diagnostics.CodeAnalysis;
using System.Runtime.CompilerServices;

namespace SpriteMaster.Core;

internal static partial class OnDrawImpl {
	[MethodImpl(Runtime.MethodImpl.Inline)]
	private static bool GetIsSliced(Bounds bounds, XTexture2D reference, [NotNullWhen(true)] out Config.TextureRef? result) {
		return reference.Meta().CheckSliced(bounds, out result);
	}

	private static bool Cleanup(this ref Bounds sourceBounds, XTexture2D reference) {
		if (Config.ClampInvalidBounds && !sourceBounds.ClampToChecked(reference.Extent(), out var clampedBounds)) {
			//Debug.Warning($"Draw.Cleanup: '{reference.SafeName()}' bounds '{sourceBounds}' are not contained in reference bounds '{(Bounds)reference.Bounds}' - clamped ({(sourceBounds.Degenerate ? "degenerate" : "")})");
			sourceBounds = clampedBounds;
		}

		// Let's just skip potentially invalid draws since I have no idea what to do with them.
		return !sourceBounds.Degenerate;
	}

	// Odds are high that we will run into a small working set of textures/sprites being drawn repeatedly
	// (interleaved tiles, crops, shadows, UI). A small thread-local MRU cache eliminates per-draw lock contention
	// and avoids repeated SpriteMap lookups for interleaved draw calls.
	private const int DrawCacheCapacity = 8;
	private static long DrawCacheGeneration = 0;

	[ThreadStatic]
	private static DrawCacheState? ThreadDrawCache;

	private struct CachedDrawEntry {
		internal XTexture2D? Reference;
		internal ManagedSpriteInstance? Instance;
		internal uint ExpectedScale;
		internal Bounds Source;
		internal Bounds UpdatedSource;
		internal bool Valid;
	}

	private sealed class DrawCacheState {
		internal readonly CachedDrawEntry[] Entries = new CachedDrawEntry[DrawCacheCapacity];
		internal long Generation = -1;
		internal int NextSlot = 0;

		internal void Reset(long generation) {
			Array.Clear(Entries, 0, Entries.Length);
			NextSlot = 0;
			Generation = generation;
		}
	}

	internal static void ResetLastDrawCache() {
		System.Threading.Interlocked.Increment(ref DrawCacheGeneration);
	}

	private static bool FetchScaledTexture(
		this XTexture2D reference,
		uint expectedScale,
		ref Bounds source,
		[NotNullWhen(true)] out ManagedSpriteInstance? spriteInstance,
		bool create = false
	) {
		if (expectedScale <= 1U && !SMConfig.Resample.ForceOverScaling) {
			spriteInstance = null;
			return false;
		}

		var cache = ThreadDrawCache ??= new DrawCacheState();
		long currentGen = System.Threading.Volatile.Read(ref DrawCacheGeneration);
		if (cache.Generation != currentGen) {
			cache.Reset(currentGen);
		}

		var entries = cache.Entries;
		for (int i = 0; i < DrawCacheCapacity; ++i) {
			ref var entry = ref entries[i];
			if (
				entry.Valid &&
				ReferenceEquals(entry.Reference, reference) &&
				entry.ExpectedScale == expectedScale &&
				entry.Source == source
			) {
				var cachedInstance = entry.Instance;
				if (cachedInstance is not null && cachedInstance.IsReady && !cachedInstance.IsDisposed && !cachedInstance.Suspended) {
					source = entry.UpdatedSource;
					spriteInstance = cachedInstance;
					return true;
				}
				entry.Valid = false;
				entry.Reference = null;
				entry.Instance = null;
				break;
			}
		}

		var originalSource = source;
		var invert = source.Invert;
		spriteInstance = reference.FetchScaledTexture(
			expectedScale: expectedScale,
			source: ref source,
			allowCache: out bool allowCache,
			create: create
		);
		source.Invert = invert;

		if (spriteInstance is not null) {
			if (allowCache) {
				int slot = cache.NextSlot;
				cache.NextSlot = (slot + 1) & (DrawCacheCapacity - 1);
				entries[slot] = new CachedDrawEntry {
					Reference = reference,
					Instance = spriteInstance,
					ExpectedScale = expectedScale,
					Source = originalSource,
					UpdatedSource = source,
					Valid = true
				};
			}

			return true;
		}

		return false;
	}

	private static ManagedSpriteInstance? FetchScaledTexture(
		this XTexture2D reference,
		uint expectedScale,
		ref Bounds source,
		out bool allowCache,
		bool create = false
	) {
		var clampedSource = source;

		allowCache = false;

		try {
			if (reference is InternalTexture2D) {
				return null;
			}

			// If the (potentially-clamped) source bounds are invalid, return null
			if (!clampedSource.Cleanup(reference)) {
				return null;
			}

			// If the reference texture's dimensions are invalid, return null
			if (reference.Width < 1 || reference.Height < 1) {
				return null;
			}

			var extent = reference.Extent();

			// If the reference texture is too small to consider resampling, return null
			if (extent.MaxOf <= Config.Resample.MinimumTextureDimensions) {
				return null;
			}

			bool isSliced = false;
			if (GetIsSliced(clampedSource, reference, out var textureRef)) {
				clampedSource = textureRef.Value.Bounds.IsEmpty ? extent : textureRef.Value.Bounds;
				isSliced = true;
			}

			allowCache = true;

			var spriteInstance = create ?
				ManagedSpriteInstance.FetchOrCreate(texture: reference, source: clampedSource, expectedScale: expectedScale, sliced: isSliced, allowCache: out allowCache) :
				ManagedSpriteInstance.Fetch(texture: reference, source: clampedSource, expectedScale: expectedScale);

			if (spriteInstance is null || !spriteInstance.IsReady) {
				return null;
			}

			var t = spriteInstance.Texture!;

			if (!t.Validate()) {
				return null;
			}

			source = t.Dimensions;

			return spriteInstance;
		}
		catch (Exception ex) {
			ex.PrintError();
		}

		return null;
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	private static bool Validate(this ManagedTexture2D texture) => !texture.IsDisposed;

	private static void GetDrawParameters(XTexture2D texture, XRectangle? source, out Bounds bounds, out float scaleFactor) {
		var sourceRectangle = (Bounds)source.GetValueOrDefault(new(0, 0, texture.Width, texture.Height));

		bool isWater;
		if (texture is not InternalTexture2D) {
			var meta = texture.Meta();
			meta.UpdateLastAccess();
			isWater = SpriteOverrides.IsWater(sourceRectangle, meta);
		}
		else {
			isWater = SpriteOverrides.IsWater(sourceRectangle, texture);
		}

		scaleFactor = isWater ? 4.0f : 1.0f;

		ReportOnceValidations.Validate(sourceRectangle, texture);
		bounds = sourceRectangle;
	}
}
