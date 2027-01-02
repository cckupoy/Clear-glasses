using LinqFasterer;
using Microsoft.Xna.Framework.Graphics;
using SpriteMaster.Caching;
using SpriteMaster.Configuration;
using SpriteMaster.Extensions;
using SpriteMaster.Hashing;
using SpriteMaster.Metadata;
using SpriteMaster.Resample.Passes;
using SpriteMaster.Tasking;
using SpriteMaster.Types;
using SpriteMaster.Types.Fixed;
using SpriteMaster.Types.Spans;
using System;
using System.Buffers;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace SpriteMaster.Resample;

internal sealed class Resampler {
	internal enum ResampleStatus {
		Unknown = -1,
		Success = 0,
		Failure = 1,
		DisabledGradient = 2,
		DisabledSolid = 3,
		Disabled = 4,
	}

	[MethodImpl(Runtime.MethodImpl.Inline)]
	internal static void PurgeHash(XTexture2D reference) {
		reference.Meta().CachedRawData = null;
	}

	internal static ulong GetHash(SpriteInfo input, TextureType textureType) {
		// Need to make Hashing.CombineHash work better.
		var hash = input.Hash;

		if (Config.Resample.EnableDynamicScale) {
			hash = HashUtility.Combine(hash, HashUtility.Rehash(input.ExpectedScale));
		}

		if (textureType == TextureType.Sprite) {
			hash = HashUtility.Combine(hash, input.Bounds.Extent.GetLongHashCode());
		}
		return hash;
	}

	internal static ulong? GetHash(in SpriteInfo.Initializer input, TextureType textureType) {
		if (!input.Hash.HasValue) {
			return null;
		}

		// Need to make Hashing.CombineHash work better.
		var hash = input.Hash.Value;

		if (Config.Resample.EnableDynamicScale) {
			hash = HashUtility.Combine(hash, HashUtility.Rehash(input.ExpectedScale));
		}

		if (textureType == TextureType.Sprite) {
			hash = HashUtility.Combine(hash, input.Bounds.Extent.GetLongHashCode());
		}
		return hash;
	}

	private static readonly WeakSet<XTexture2D> GarbageMarkSet = new();

	private const int WaterBlock = 4;

	// TODO : use MemoryFailPoint class. Extensively.

	private enum GammaState {
		Linear,
		Gamma
	}

	//internal static readonly ArrayPool<Color16> ResamplerArrayPool = ArrayPool<Color16>.Shared;

	[StructLayout(LayoutKind.Auto)]
	private readonly ref struct NewTextureResult {
		internal readonly ResampleStatus Status { get; init; } = default;
		internal readonly ReadOnlyPinnedSpan<byte> Data { get; init; } = default;
		internal readonly byte[]? DataArray { get; init; } = null;
		internal readonly int DataLength { get; init; } = 0;
		internal readonly Vector2B Wrapped { get; init; } = default;
		internal readonly uint Scale { get; init; } = default;
		internal readonly Vector2I Size { get; init; } = default;
		internal readonly TextureFormat Format { get; init; } = default;
		internal readonly PaddingQuad Padding { get; init; } = default;
		internal readonly Vector2I BlockPadding { get; init; } = default;
		internal readonly IScalerInfo? ScalerInfo { get; init; } = default;
		internal readonly bool IsGradient { get; init; } = default;

		public NewTextureResult() { }

		private NewTextureResult(ResampleStatus status) {
			Status = status;
		}

		internal static NewTextureResult FromFailure(ResampleStatus status) => new(status);
	}

	private static unsafe NewTextureResult CreateNewTexture(
		ManagedSpriteInstance texture,
		bool async,
		SpriteInfo input,
		string hashString,
		Vector2B wrapped,
		uint scale
	) {
		if (input.ReferenceData is null) {
			throw new ArgumentNullException(nameof(input.ReferenceData));
		}

		string MakeDumpPath(in Analysis.LegacyResults? analysis = null, PaddingQuad? padding = null, string? subPath = null, string[]? modifiers = null) {
			var normalizedName = input.Reference.NormalizedName().Replace('\\', '.');
			var dumpPath = new StringBuilder();
			dumpPath.Append($"{normalizedName}.{hashString}");
			if (analysis.HasValue) {
				static string SimplifyBools(Vector2B vec) {
					return $"{vec.X.ToInt()}{vec.Y.ToInt()}";
				}

				dumpPath.Append($"-wrap[{SimplifyBools(analysis.Value.Wrapped)}]-repeat[{SimplifyBools(analysis.Value.Repeat.Horizontal)},{SimplifyBools(analysis.Value.Repeat.Vertical)}]");
			}
			if (padding.HasValue) {
				dumpPath.Append($"-pad[{padding.Value.X},{padding.Value.Y}]");
			}
			if (modifiers is not null && modifiers.Length > 0) {
				dumpPath.Append($".{string.Join(',', modifiers)}");
			}
			if (subPath is not null) {
				return FileCache.GetDumpPath(subPath, $"{dumpPath}.png");
			}
			else {
				return FileCache.GetDumpPath($"{dumpPath}.png");
			}
		}

		if (Config.Debug.Sprite.DumpReference) {
			Textures.DumpTexture(
				source: input.ReferenceData,
				sourceSize: input.ReferenceSize,
				destBounds: input.Bounds,
				path: MakeDumpPath(modifiers: new[] { "reference" })
			);
		}

		var initialGammaState = GammaState.Gamma;
		var currentGammaState = initialGammaState;

		bool directImage = input.TextureType == TextureType.SlicedImage;
		Bounds inputBounds;
		switch (input.TextureType) {
			case TextureType.Sprite:
				inputBounds = input.Bounds;
				break;
			case TextureType.Image:
				inputBounds = input.ReferenceSize;
				break;
			case TextureType.SlicedImage:
				inputBounds = input.Bounds;
				break;
			default:
				throw new NotImplementedException("Unknown Texture Type provided");
		}

		// Water in the game is pre-upscaled by 4... which is weird.
		int blockSize = 1;
		if (input.IsWater) {
			blockSize = WaterBlock;
		}
		/*
		else if (input.IsFont && FontBlock != 1) {
			blockSize = FontBlock;
			scale = Config.Resample.MaxScale;
		}
		*/
		else if (SMConfig.Resample.FourXTextures.AnyF(prefix => input.Reference.NormalizedName().StartsWith(prefix))) {
			blockSize = 4;
		}
		else if (SMConfig.Resample.TwoXTextures.AnyF(prefix => input.Reference.NormalizedName().StartsWith(prefix))) {
			blockSize = 2;
		}
		else if (SMConfig.Resample.BlockMultipleAnalysis.Enabled) {
			blockSize = BlockMultipleAnalysis.Analyze(
				data: input.ReferenceData.AsSpan<Color8>(),
				textureBounds: input.Reference.Bounds,
				spriteBounds: inputBounds,
				stride: input.ReferenceSize.Width
			);
		}

		if (blockSize == Math.Max(inputBounds.Width, inputBounds.Height)) {
			if (!Config.Resample.Recolor.Enabled && !Config.Resample.Filters.IsEnabled) {
				return NewTextureResult.FromFailure(ResampleStatus.DisabledSolid);
			}
		}

		// TODO : handle inverted input.Bounds
		ReadOnlySpan<Color8> spriteRawData8;
		Vector2I spriteRawExtent;
		if (blockSize <= 1 && inputBounds == input.Reference.Bounds) {
			spriteRawData8 = input.ReferenceData.AsReadOnlySpan<Color8>();
			spriteRawExtent = inputBounds.Extent;
		}
		else {
			spriteRawData8 = ExtractSprite.Extract(
				data: input.ReferenceData.AsSpan<Color8>(),
				textureBounds: input.Reference.Bounds,
				spriteBounds: inputBounds,
				stride: input.ReferenceSize.Width,
				block: blockSize,
				newExtent: out spriteRawExtent
			);
		}

		int originalTexels = spriteRawExtent.Area;

		/*
		if (Config.Debug.Sprite.DumpReference) {
			Textures.DumpTexture(
				source: spriteRawData8,
				sourceSize: spriteRawExtent,
				destBounds: spriteRawExtent,
				path: MakeDumpPath(modifiers: new[] { "reference", "reduced" })
			);
		}
		*/

		// At this point, rawData includes just the sprite's raw data.

		var analysis = Analysis.AnalyzeLegacy(
			reference: input.Reference,
			data: spriteRawData8,
			bounds: spriteRawExtent,
			wrapped: input.Wrapped
		);

		bool isGradient = analysis.MaxChannelShades >= Config.Resample.Analysis.MinimumGradientShades && (analysis.GradientDiagonal.Any || analysis.GradientAxial.Any);

		bool fullPremultiplyAlpha = true;
		bool premultiplyAlpha = Config.Resample.PremultiplyAlpha;
		bool gammaCorrect = Config.Resample.AssumeGammaCorrected;

		double opaqueProportion = (double)analysis.OpaqueCount / spriteRawExtent.Area;
		if (!isGradient) {
			if (opaqueProportion <= Config.Resample.Analysis.MinimumPremultipliedOpaqueProportion) {
				fullPremultiplyAlpha = false;
				// TODO : I want to remove this line, but it's causing a single-line artifact in wet HoeDirt that I haven't resolved yet.
				//premultiplyAlpha = false;
				//gammaCorrect = false;
			}
		}
		else {
			if (opaqueProportion >= Config.Resample.Analysis.MaximumGradientOpaqueProportion) {
				isGradient = false;
			}
		}

		if (isGradient) {
			var blacklist = Config.Resample.GradientBlacklistPatterns;
			foreach (var blacklistPattern in blacklist) {
				if (blacklistPattern.IsMatch(input.Reference.NormalizedName())) {
					isGradient = false;
					break;
				}
			}
		}

		if (isGradient) {
			if (Config.Debug.Sprite.DumpReference) {
				Textures.DumpTexture(
					source: input.ReferenceData,
					sourceSize: input.ReferenceSize,
					destBounds: input.Bounds,
					path: MakeDumpPath(analysis: analysis, subPath: "gradient", modifiers: new[] { "reference" })
				);
			}
		}

		Scaler scalerType;
		switch (input.Reference.Meta().Type) {
			default:
			case Texture2DMeta.SpriteType.Sprite:
				scalerType = isGradient ? input.ScalerGradient : input.Scaler;
				break;
			case Texture2DMeta.SpriteType.Portrait:
				scalerType = input.ScalerPortrait;
				break;
			case Texture2DMeta.SpriteType.LargeText:
			case Texture2DMeta.SpriteType.SmallText:
				scalerType = input.ScalerText;
				break;
		}

		if (
			!Config.Resample.Filters.IsEnabled && 
			!Config.Resample.Recolor.Enabled &&
			!Config.Resample.IsEnabled ||
			scalerType == Scaler.None
		) {
			return NewTextureResult.FromFailure(isGradient ? ResampleStatus.DisabledGradient : ResampleStatus.Disabled);
		}

		if (analysis.MaxChannelShades <= 1) {
			// If the sprite only has _one_ shade, resampling makes zero sense.
			if (Config.Debug.Sprite.DumpReference) {
				Textures.DumpTexture(
					source: input.ReferenceData,
					sourceSize: input.ReferenceSize,
					destBounds: input.Bounds,
					path: MakeDumpPath(analysis: analysis, subPath: "shadeless", modifiers: new[] { "reference" })
				);
			}
			if (!Config.Resample.Recolor.Enabled && !Config.Resample.Filters.IsEnabled) {
				return NewTextureResult.FromFailure(ResampleStatus.DisabledSolid);
			}
		}

		bool resamplingAllowed = Config.Resample.IsEnabled || (Configuration.Preview.Override.Instance?.Scaler ?? Config.Resample.Scaler) == Scaler.None;

		if (Config.Resample.EnableWrappedAddressing) {
			wrapped = analysis.Wrapped;
		}
		else {
			wrapped = (false, false);
		}

		var scaledSize = resamplingAllowed ? spriteRawExtent * scale : spriteRawExtent;

		// Widen data using pooled Color16 buffers to eliminate LOH/GC churn on mobile & desktop.
		Color16[]? rentedSpriteRaw = ArrayPool<Color16>.Shared.Rent(spriteRawData8.Length);
		Color16[]? rentedBitmapWide = null;
		byte[] bitmapBytes;
		int resultByteLength;
		bool usePinnedOutput = Config.Extras.OpenGL.Enabled;
		PaddingQuad padding = default;
		IScalerInfo? scalerInfo;

		try {
			var spriteRawData = rentedSpriteRaw.AsSpan(0, spriteRawData8.Length);
			Color16.Convert(spriteRawData8, spriteRawData, spriteRawData8.Length);

			// Apply recolor
			if (Config.Resample.Recolor.Enabled) {
				float rScalar = (float)Config.Resample.Recolor.RScalar;
				float gScalar = (float)Config.Resample.Recolor.GScalar;
				float bScalar = (float)Config.Resample.Recolor.BScalar;

				for (int i = 0; i < spriteRawData.Length; ++i) {
					ref Color16 color = ref spriteRawData[i];
					float r = Math.Clamp(color.R.RealF * rScalar, 0.0f, 1.0f);
					float g = Math.Clamp(color.G.RealF * gScalar, 0.0f, 1.0f);
					float b = Math.Clamp(color.B.RealF * bScalar, 0.0f, 1.0f);
					color.R = Fixed16.FromReal(r);
					color.G = Fixed16.FromReal(g);
					color.B = Fixed16.FromReal(b);
				}
			}

			if (Config.Resample.Filters.IsEnabled) {
				ApplyFilters(spriteRawData);
			}

			Span<Color16> bitmapDataWide = spriteRawData;

			scalerInfo = Scalers.IScaler.GetScalerInfo(scalerType);

			if (scalerInfo is not null) {
				scale *= (uint)blockSize;
				scale = Math.Clamp(scale, (uint)scalerInfo.MinScale, (uint)scalerInfo.MaxScale);

				// Adjust the scale value so that it is within the preferred dimensional limits
				if (Config.Resample.Scale) {
					int preferredMaxDimension = Config.PreferredMaxTextureDimension;
					var originalScale = scale;
					scale = 2;
					for (uint s = originalScale; s > 2U; --s) {
						var newDimensions = spriteRawExtent * s;
						if (newDimensions.MaxOf <= preferredMaxDimension) {
							scale = s;
							break;
						}
					}
				}

				premultiplyAlpha = premultiplyAlpha && scalerInfo.PremultiplyAlpha;
				gammaCorrect = gammaCorrect && scalerInfo.GammaCorrect; // There is no reason to perform this pass with EPX, as EPX does not blend.

				bool handlePadding = !directImage;

				if (handlePadding) {
					if (Padding.IsBlacklisted(inputBounds, input.Reference)) {
						handlePadding = false;
					}
				}

				// Apply padding to the sprite if necessary
				if (handlePadding) {
					spriteRawData = Padding.Apply(
						data: spriteRawData,
						spriteSize: spriteRawExtent,
						scale: scale,
						input: input,
						forcePadding: input.IsFont || input.Reference.Format.IsCompressed(),
						analysis: analysis,
						padding: out padding,
						paddedSize: out spriteRawExtent
					);
				}

				scaledSize = spriteRawExtent * scale;

				rentedBitmapWide = ArrayPool<Color16>.Shared.Rent(scaledSize.Area);
				bitmapDataWide = rentedBitmapWide.AsSpan(0, scaledSize.Area);

				try {
					var doWrap = wrapped | input.IsWater;

					if (gammaCorrect && currentGammaState == GammaState.Gamma) {
						GammaCorrection.Linearize(spriteRawData, spriteRawExtent);
						currentGammaState = GammaState.Linear;
					}

					if (premultiplyAlpha) {
						PremultipliedAlpha.Reverse(spriteRawData, spriteRawExtent, fullPremultiplyAlpha);
					}

					if (Config.Resample.Deposterization.PreEnabled) {
						spriteRawData = Deposterize.Enhance(spriteRawData, spriteRawExtent, doWrap);

						if (Config.Debug.Sprite.DumpReference) {
							Textures.DumpTexture(
								source: spriteRawData,
								sourceSize: spriteRawExtent,
								adjustGamma: 2.2,
								path: MakeDumpPath(analysis: analysis, modifiers: new[] { "reference", "deposter" })
							);
						}
					}

					var scaler = scalerInfo.Interface;

					var scalerConfig = scaler.CreateConfig(
						wrapped: doWrap,
						hasAlpha: true,
						gammaCorrected: currentGammaState == GammaState.Gamma
					);

					bitmapDataWide = scaler.Apply(
						configuration: scalerConfig,
						scaleMultiplier: scale,
						sourceData: spriteRawData,
						sourceSize: spriteRawExtent,
						targetSize: scaledSize,
						targetData: bitmapDataWide
					);

					if (Config.Resample.Deposterization.PostEnabled) {
						bitmapDataWide = Deposterize.Enhance(bitmapDataWide, scaledSize, doWrap);
					}

					if (Config.Resample.UseColorEnhancement) {
						bitmapDataWide = Recolor.Enhance(bitmapDataWide, scaledSize);
					}

					if (premultiplyAlpha) {
						PremultipliedAlpha.Apply(bitmapDataWide, scaledSize, fullPremultiplyAlpha);
					}

					if (gammaCorrect && currentGammaState == GammaState.Linear) {
						GammaCorrection.Delinearize(bitmapDataWide, scaledSize);
						currentGammaState = GammaState.Gamma;
					}
				}
				catch (Exception ex) {
					ex.PrintError();
					throw;
				}
			}
			{
				scale = 1;
			}

			if (Config.Debug.Sprite.DumpResample) {
				Textures.DumpTexture(
					source: bitmapDataWide,
					sourceSize: scaledSize,
					path: MakeDumpPath(analysis: analysis, padding: padding, modifiers: new[] { "resample", })
				);
			}

			{
				var scaledSizeClamped = scaledSize.Min(Config.ClampDimension);
				if (scaledSize != scaledSizeClamped) {
					if (scaledSize.Width < scaledSizeClamped.Width || scaledSize.Height < scaledSizeClamped.Height) {
						throw new Exception($"Resampled texture size {scaledSize} is smaller than expected {scaledSizeClamped}");
					}

					Debug.Trace($"Sprite {texture.NormalizedName()} requires rescaling");
				}
			}

			if (currentGammaState != initialGammaState) {
				throw new Exception("Gamma State Mismatch");
			}

			// Narrow directly into byte[] (pinned only when low-level OpenGL construct is enabled).
			bitmapBytes = Color8.ConvertToByteArray(bitmapDataWide, pinned: usePinnedOutput);
		}
		finally {
			ArrayPool<Color16>.Shared.Return(rentedSpriteRaw);
			if (rentedBitmapWide is not null) {
				ArrayPool<Color16>.Shared.Return(rentedBitmapWide);
			}
		}

		TextureFormat format = TextureFormat.Color;
		Span<Color8> bitmapData = MemoryMarshal.Cast<byte, Color8>(bitmapBytes.AsSpan());

		Vector2I blockPadding = default;

		// Single cache-friendly row-major pass to find non-transparent bounding box.
		if (Config.Resample.TrimExcessTransparency) {
			int minX = scaledSize.X;
			int minY = scaledSize.Y;
			int maxX = -1;
			int maxY = -1;

			for (int y = 0; y < scaledSize.Y; ++y) {
				int rowOffset = scaledSize.X * y;
				for (int x = 0; x < scaledSize.X; ++x) {
					if (bitmapData[rowOffset + x].A != 0) {
						if (y < minY) minY = y;
						if (y > maxY) maxY = y;
						if (x < minX) minX = x;
						if (x > maxX) maxX = x;
					}
				}
			}

			if (maxX < 0) {
				// Entire texture is transparent.
				return NewTextureResult.FromFailure(ResampleStatus.DisabledSolid);
			}

			int endX = maxX + 1;
			int endY = maxY + 1;

			if (minX != 0 || minY != 0 || endX != scaledSize.X || endY != scaledSize.Y) {
				padding.X -= new Vector2F(minX, 0);
				padding.Y -= new Vector2F(minY, 0);
				padding.X.Y += -(scaledSize.X - endX);
				padding.Y.Y += -(scaledSize.Y - endY);

				if (minX == 0 && endX == scaledSize.X) {
					int offset = minY * scaledSize.X;
					int extent = (endY - minY) * scaledSize.X;
					bitmapData.Slice(offset, extent).CopyTo(bitmapData.Slice(0, extent));
					bitmapData = bitmapData.Slice(0, extent);
					scaledSize -= (0, minY + (scaledSize.Y - endY));
				}
				else {
					int targetWidth = endX - minX;
					int targetHeight = endY - minY;
					int sourceStride = scaledSize.X;
					int targetStride = targetWidth;
					int sourceOffset = (minY * sourceStride) + minX;
					int targetOffset = 0;

					for (int y = 0; y < targetHeight; ++y) {
						var sourceSlice = bitmapData.Slice(sourceOffset, targetWidth);
						var targetSlice = bitmapData.Slice(targetOffset, targetWidth);
						sourceSlice.CopyTo(targetSlice);
						sourceOffset += sourceStride;
						targetOffset += targetStride;
					}

					bitmapData = bitmapData.Slice(0, targetWidth * targetHeight);
					scaledSize -= (minX + (scaledSize.X - endX), minY + (scaledSize.Y - endY));
				}
			}
		}

		resultByteLength = bitmapData.Length * sizeof(Color8);
		ReadOnlyPinnedSpan<byte> resultPinnedData = usePinnedOutput
			? ReadOnlyPinnedSpan<byte>.FromInternal(bitmapBytes, bitmapBytes.AsSpan(0, resultByteLength))
			: default;
		PinnedSpan<byte> encodedData = default;
		byte[]? resultByteArray = bitmapBytes;

		// TODO : For some reason, block compression gives incorrect results with EPX. I need to investigate this at some point.
		if (Config.Resample.BlockCompression.Enabled && scaledSize.MinOf >= 4 && (scalerInfo?.BlockCompress ?? true)) {
			// Check for special cases
			bool hasAlpha = true;
			bool isPunchThroughAlpha = false;
			bool isMasky = false;
			bool hasR = true;
			bool hasG = true;
			bool hasB = true;
			{
				const int maxShades = byte.MaxValue + 1;

				int* alpha = stackalloc int[maxShades];
				Unsafe.InitBlockUnaligned(alpha, 0, sizeof(int) * maxShades);
				int* blue = stackalloc int[maxShades];
				Unsafe.InitBlockUnaligned(blue, 0, sizeof(int) * maxShades);
				int* green = stackalloc int[maxShades];
				Unsafe.InitBlockUnaligned(green, 0, sizeof(int) * maxShades);
				int* red = stackalloc int[maxShades];
				Unsafe.InitBlockUnaligned(red, 0, sizeof(int) * maxShades);

				for (int i = 0; i < bitmapData.Length; ++i) {
					var color = bitmapData[i];
					alpha[color.A.Value]++;
					blue[color.B.Value]++;
					green[color.G.Value]++;
					red[color.R.Value]++;
				}

				hasR = red[0] != bitmapData.Length;
				hasG = green[0] != bitmapData.Length;
				hasB = blue[0] != bitmapData.Length;

				isPunchThroughAlpha = isMasky = alpha[0] + alpha[maxShades - 1] == bitmapData.Length;
				hasAlpha = alpha[maxShades - 1] != bitmapData.Length;

				if (hasAlpha && !isPunchThroughAlpha) {
					var alphaDeviation = Statistics.StandardDeviation(alpha, maxShades, 1, maxShades - 2);
					isMasky = alphaDeviation < Config.Resample.BlockCompression.HardAlphaDeviationThreshold;
				}
			}

			ReadOnlySpan<Color8> uncompressedBitmapData = bitmapData;
			var originalScaledSizeClamped = scaledSize;
			Vector2I originalBlockPadding = blockPadding;

			if (!Decoder.BlockDecoderCommon.IsBlockMultiple(scaledSize)) {
				var blockPaddedSize = scaledSize + 3 & ~3;

				var spanDst = SpanExt.Make<Color8>(blockPaddedSize.Area);
				var spanSrc = bitmapData;

				int y;
				// Copy data
				for (y = 0; y < scaledSize.Y; ++y) {
					var newBufferOffset = y * blockPaddedSize.X;
					var bitmapOffset = y * scaledSize.X;

					int rowSize = scaledSize.X;

					spanSrc.Slice(bitmapOffset, rowSize).CopyTo(
						spanDst.Slice(newBufferOffset, rowSize)
					);

					// Extend X across
					spanDst.Slice(newBufferOffset + rowSize, blockPaddedSize.X - rowSize).Fill(
						spanSrc[bitmapOffset + rowSize - 1]
					);
				}
				// Extend existing data
				var lastY = y - 1;
				var sourceOffset = lastY * blockPaddedSize.X;
				for (; y < blockPaddedSize.Y; ++y) {
					int newBufferOffset = y * blockPaddedSize.X;

					int padSize = blockPaddedSize.X;

					spanDst.Slice(sourceOffset, padSize).CopyTo(
						spanDst.Slice(newBufferOffset, padSize)
					);
				}

				uncompressedBitmapData = spanDst;
				blockPadding += blockPaddedSize - scaledSize;
				scaledSize = blockPaddedSize;
			}

			if (TextureEncode.Encode(
					data: uncompressedBitmapData,
#pragma warning disable CS9091
					format: ref format,
#pragma warning restore CS9091
					dimensions: scaledSize,
					hasAlpha: hasAlpha,
					isPunchthroughAlpha: isPunchThroughAlpha,
					isMasky: isMasky,
					hasR: hasR,
					hasG: hasG,
					hasB: hasB,
					result: out encodedData
				)) {
				resultPinnedData = encodedData;
				resultByteArray = null;
				resultByteLength = encodedData.Length;
			}
			else {
				blockPadding = originalBlockPadding;
				scaledSize = originalScaledSizeClamped;
			}
		}

		return new() {
			Status = ResampleStatus.Success,
			Data = resultPinnedData,
			DataArray = resultByteArray,
			DataLength = resultByteLength,
			Wrapped = wrapped,
			Scale = scale,
			Size = scaledSize,
			Format = format,
			Padding = padding,
			BlockPadding = blockPadding,
			ScalerInfo = scalerInfo,
			IsGradient = isGradient
		};
	}

	internal static ManagedTexture2D? Upscale(ManagedSpriteInstance spriteInstance, ref uint scale, SpriteInfo input, ulong hash, ref Vector2B wrapped, bool async) {
		try {
			// Try to process the texture twice. Garbage collect after a failure, maybe it'll work then.
			for (int i = 0; i < 2; ++i) {
				try {
					var resultTexture = UpscaleInternal(
						spriteInstance: spriteInstance,
						scale: ref scale,
						input: input,
						hash: hash,
						wrapped: ref wrapped,
						async: async,
						result: out var result
					);

					if (result is not (ResampleStatus.DisabledGradient or ResampleStatus.DisabledSolid)) {
						return resultTexture;
					}

					if (result != ResampleStatus.DisabledSolid) {
						Debug.Trace($"Skipping resample of {spriteInstance.Name} {input.Bounds}: {result}");
					}
					spriteInstance.NoResample = true;
					if (input.Reference is { } texture) {
						texture.Meta().AddNoResample(input.Bounds);
					}

					return null;

				}
				catch (OutOfMemoryException) {
					Debug.Warning("OutOfMemoryException encountered during Upscale, garbage collecting and deferring.");
					Garbage.Collect(compact: true, blocking: true, background: false);
				}
			}
		}
		catch (Exception ex) {
			Debug.Error($"Internal Error processing '{input}'", ex);
		}

		spriteInstance.Texture = null;
		return null;
	}

	private static ManagedTexture2D? UpscaleInternal(ManagedSpriteInstance spriteInstance, ref uint scale, SpriteInfo input, ulong hash, ref Vector2B wrapped, bool async, out ResampleStatus result) {
		var spriteFormat = TextureFormat.Color;

		if (Config.Garbage.CollectAccountUnownedTextures && GarbageMarkSet.Add(input.Reference)) {
			Garbage.Mark(input.Reference);
			// TODO : this won't be hit if the object is finalized without disposal
			input.Reference.Disposing += (obj, _) => {
				Garbage.Unmark((XTexture2D)obj!);
			};
		}

		var hashString = hash.ToString("x");

		result = ResampleStatus.Unknown;

		try {
			var newSize = Vector2I.Zero;

			var cachePath = FileCache.GetPath($"{hashString}.cache");

			ReadOnlyPinnedSpan<byte> pinnedBitmapData = default;
			byte[]? bitmapDataArray = null;
			int bitmapDataLength = 0;
			try {
				if (FileCache.Fetch(
					path: cachePath,
					scale: out var fetchScale,
					size: out newSize,
					format: out spriteFormat,
					wrapped: out wrapped,
					padding: out spriteInstance.Padding,
					blockPadding: out spriteInstance.BlockPadding,
					scalerInfo: out spriteInstance.ScalerInfo,
					gradient: out bool gradient,
					data: out var cachedBytes
				) && cachedBytes is { Length: > 0 }) {
					scale = fetchScale;

					var referenceScaler = input.Reference.Meta().Type switch {
						Texture2DMeta.SpriteType.Portrait => input.ScalerPortrait,
						Texture2DMeta.SpriteType.LargeText or Texture2DMeta.SpriteType.SmallText => input.ScalerText,
						_ => gradient ? input.ScalerGradient : input.Scaler
					};
					if (spriteInstance.ScalerInfo?.Scaler != referenceScaler) {
						bitmapDataArray = null;
						bitmapDataLength = 0;
						ModDiagnostics.RecordDiskCacheMiss();
					}
					else {
						bitmapDataArray = cachedBytes;
						bitmapDataLength = cachedBytes.Length;
						ModDiagnostics.RecordDiskCacheHit();
					}
				}
				else {
					bitmapDataArray = null;
					bitmapDataLength = 0;
					ModDiagnostics.RecordDiskCacheMiss();
				}
			}
			catch (Exception ex) {
				ex.PrintWarning();
				ModDiagnostics.RecordDiskCacheError();
				bitmapDataArray = null;
				bitmapDataLength = 0;
			}

			if (bitmapDataLength == 0) {
				bool isGradient = false;

				try {
					var newTextureResult = CreateNewTexture(
						texture: spriteInstance,
						async: async,
						input: input,
						hashString: hashString,
						wrapped: wrapped,
						scale: scale
					);
					pinnedBitmapData = newTextureResult.Data;
					bitmapDataArray = newTextureResult.DataArray;
					bitmapDataLength = newTextureResult.DataLength;
					wrapped = newTextureResult.Wrapped;
					scale = newTextureResult.Scale;
					newSize = newTextureResult.Size;
					spriteFormat = newTextureResult.Format;
					spriteInstance.Padding = newTextureResult.Padding;
					spriteInstance.BlockPadding = newTextureResult.BlockPadding;
					spriteInstance.ScalerInfo = newTextureResult.ScalerInfo;
					isGradient = newTextureResult.IsGradient;
					result = newTextureResult.Status;

					if (result is (ResampleStatus.DisabledGradient or ResampleStatus.DisabledSolid or ResampleStatus.Disabled)) {
						return null;
					}
				}
				catch (OutOfMemoryException) {
					Debug.Error($"OutOfMemoryException thrown trying to create texture [texture: {spriteInstance.NormalizedName()}, bounds: {input.Bounds}, textureSize: {input.ReferenceSize}, scale: {scale}]");
					throw;
				}

				try {
					if (bitmapDataArray is not null) {
						FileCache.Save(
							path: cachePath,
							scale: scale,
							size: newSize,
							format: spriteFormat,
							wrapped: wrapped,
							padding: spriteInstance.Padding,
							blockPadding: spriteInstance.BlockPadding,
							scalerInfo: spriteInstance.ScalerInfo,
							gradient: isGradient,
							data: bitmapDataArray,
							dataLength: bitmapDataLength
						);
					}
					else if (!pinnedBitmapData.IsEmpty) {
						FileCache.Save(
							path: cachePath,
							scale: scale,
							size: newSize,
							format: spriteFormat,
							wrapped: wrapped,
							padding: spriteInstance.Padding,
							blockPadding: spriteInstance.BlockPadding,
							scalerInfo: spriteInstance.ScalerInfo,
							gradient: isGradient,
							data: pinnedBitmapData
						);
					}
				}
				catch {
					// ignored
				}
			}

			spriteInstance.UnpaddedSize = newSize - (spriteInstance.Padding.Sum + spriteInstance.BlockPadding);
			spriteInstance.InnerRatio = (Vector2F)newSize / (Vector2F)spriteInstance.UnpaddedSize;

			static ManagedTexture2D? CreateTextureFixed(SpriteInfo input, ManagedSpriteInstance spriteInstance, Vector2I newSize, TextureFormat spriteFormat, ReadOnlyPinnedSpan<byte>.FixedSpan data) {
				if (input.Reference.GraphicsDevice.IsDisposed) {
					return null;
				}
				return new ManagedTexture2D(
					data: data,
					instance: spriteInstance,
					reference: input.Reference,
					dimensions: newSize,
					format: spriteFormat
				);
			}

			static ManagedTexture2D? CreateTextureArray(SpriteInfo input, ManagedSpriteInstance spriteInstance, Vector2I newSize, TextureFormat spriteFormat, byte[] data, int dataLength) {
				if (input.Reference.GraphicsDevice.IsDisposed) {
					return null;
				}
				return new ManagedTexture2D(
					data: data,
					dataLength: dataLength,
					instance: spriteInstance,
					reference: input.Reference,
					dimensions: newSize,
					format: spriteFormat
				);
			}

			var isAsync = Config.AsyncScaling.Enabled && async;
			if (!isAsync || Config.AsyncScaling.ForceSynchronousStores || DrawState.ForceSynchronous) {
				var reference = input.Reference;

				static void SyncCallFixed(
					SpriteInfo input,
					Vector2I newSize,
					TextureFormat spriteFormat,
					Texture2D reference,
					ManagedSpriteInstance spriteInstance,
					ReadOnlyPinnedSpan<byte>.FixedSpan data
				) {
					if (reference.IsDisposed || spriteInstance.IsDisposed) {
						return;
					}
					ManagedTexture2D? newTexture = null;
					try {
						newTexture = CreateTextureFixed(input, spriteInstance, newSize, spriteFormat, data);
						spriteInstance.Texture = newTexture;
						spriteInstance.Finish();
					}
					catch (Exception ex) {
						ex.PrintError();
						newTexture?.Dispose();
						spriteInstance.Dispose();
					}
				}

				static void SyncCallArray(
					SpriteInfo input,
					Vector2I newSize,
					TextureFormat spriteFormat,
					Texture2D reference,
					ManagedSpriteInstance spriteInstance,
					byte[] array,
					int dataLength
				) {
					if (reference.IsDisposed || spriteInstance.IsDisposed) {
						return;
					}
					ManagedTexture2D? newTexture = null;
					try {
						newTexture = CreateTextureArray(input, spriteInstance, newSize, spriteFormat, array, dataLength);
						spriteInstance.Texture = newTexture;
						spriteInstance.Finish();
					}
					catch (Exception ex) {
						ex.PrintError();
						newTexture?.Dispose();
						spriteInstance.Dispose();
					}
				}

				var actionName = input.Meta.CachedNormalizedName;
				if (!pinnedBitmapData.IsEmpty) {
					var fixedData = pinnedBitmapData.Fixed;
					spriteInstance.DeferredTask.SetTarget(SynchronizedTaskScheduler.Instance.QueueDeferred(
						() => SyncCallFixed(input, newSize, spriteFormat, reference, spriteInstance, fixedData),
						new(actionName, bitmapDataLength, new(reference), input.Bounds),
						priority: input.IsAnimated ? SynchronizedTaskScheduler.Priority.High : SynchronizedTaskScheduler.Priority.Normal
					)!);
				}
				else if (bitmapDataArray is not null) {
					var arrayCopyRef = bitmapDataArray;
					var lengthCopy = bitmapDataLength;
					spriteInstance.DeferredTask.SetTarget(SynchronizedTaskScheduler.Instance.QueueDeferred(
						() => SyncCallArray(input, newSize, spriteFormat, reference, spriteInstance, arrayCopyRef, lengthCopy),
						new(actionName, lengthCopy, new(reference), input.Bounds),
						priority: input.IsAnimated ? SynchronizedTaskScheduler.Priority.High : SynchronizedTaskScheduler.Priority.Normal
					)!);
				}
				return null;
			}
			else {
				ManagedTexture2D? newTexture = null;
				try {
					if (!pinnedBitmapData.IsEmpty) {
						newTexture = CreateTextureFixed(input, spriteInstance, newSize, spriteFormat, pinnedBitmapData.Fixed);
					}
					else if (bitmapDataArray is not null) {
						newTexture = CreateTextureArray(input, spriteInstance, newSize, spriteFormat, bitmapDataArray, bitmapDataLength);
					}

					if (!isAsync) {
						return newTexture;
					}

					spriteInstance.Texture = newTexture;
					spriteInstance.Finish();
					return newTexture;
				}
				catch (Exception ex) {
					ex.PrintError();
					newTexture?.Dispose();
				}
			}
		}
		catch (Exception ex) {
			ex.PrintError();
		}

		//TextureCache.Add(hash, output);
		return null;
	}

	internal static void ApplyFilters(Span<Color16> destination) {
		double s = 1 + Config.Resample.Filters.GetSaturation / 100.0;
		double b = Config.Resample.Filters.GetBrightness / 100.0;
		int t = Config.Resample.Filters.GetTemperature;
		bool doSaturate = Math.Abs(s - 1.0) > 1e-6;
		bool doBrighten = Math.Abs(b) > 1e-6;
		bool doTemperature = t != 0;
		if (!doSaturate && !doBrighten && !doTemperature) {
			return;
		}
		for (int i = 0; i < destination.Length; i++) {
			var c = destination[i];
			if (doSaturate) {
				c = c.Saturate(s);
			}
			if (doBrighten) {
				c = c.Brighten(b);
			}
			if (doTemperature) {
				c = c.AdjustTemperature(t);
			}
			destination[i] = c;
		}
	}
}
