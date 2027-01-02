using HarmonyLib;
using LinqFasterer;
using Microsoft.Xna.Framework.Graphics;
using SpriteMaster.Configuration;
using SpriteMaster.Extensions;
using SpriteMaster.Harmonize.Patches.Game;
using SpriteMaster.Harmonize.Patches.PSpriteBatch.Patch;
using SpriteMaster.Metadata;
using SpriteMaster.Resample;
using SpriteMaster.Types;
using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Reflection.Emit;
using System.Reflection;
using System.Runtime.CompilerServices;
using static SpriteMaster.Harmonize.Harmonize;

using SpriteMaster.Extensions.Reflection;
using StardewValley;
using System.Linq;

namespace SpriteMaster.Harmonize.Patches.PSpriteBatch;

[SuppressMessage("Code Quality", "IDE0051:Remove unused private members", Justification = "Harmony")]
[SuppressMessage("Style", "IDE0060:Remove unused parameter", Justification = "Harmony")]
internal static class PlatformRenderBatch {
	[DoesNotReturn]
	[MethodImpl(MethodImplOptions.NoInlining)]
	private static T ThrowModeUnimplementedException<T>(string name, TextureAddressMode addressMode) =>
		throw new NotImplementedException($"{name} {addressMode} is unimplemented");

	[DoesNotReturn]
	[MethodImpl(MethodImplOptions.NoInlining)]
	private static T ThrowModeUnimplementedException<T>(string name, TextureFilter filter) =>
		throw new NotImplementedException($"{name} {filter} is unimplemented");

	private static SamplerState GetSamplerState(TextureAddressMode addressMode, TextureFilter filter) {
		return (addressMode, filter) switch {
			(TextureAddressMode.Wrap, TextureFilter.Point) => SamplerState.PointWrap,
			(TextureAddressMode.Wrap, TextureFilter.Linear) => SamplerState.LinearWrap,
			(TextureAddressMode.Wrap, TextureFilter.Anisotropic) => SamplerState.AnisotropicWrap,
			(TextureAddressMode.Clamp, TextureFilter.Point) => SamplerState.PointClamp,
			(TextureAddressMode.Clamp, TextureFilter.Linear) => SamplerState.LinearClamp,
			(TextureAddressMode.Clamp, TextureFilter.Anisotropic) => SamplerState.AnisotropicClamp,
			(TextureAddressMode.Border, TextureFilter.Point) => DrawState.SamplerStateExt.PointBorder.Value,
			(TextureAddressMode.Border, TextureFilter.Linear) => DrawState.SamplerStateExt.LinearBorder.Value,
			(TextureAddressMode.Border, TextureFilter.Anisotropic) => DrawState.SamplerStateExt.AnisotropicBorder.Value,
			(TextureAddressMode.Mirror, TextureFilter.Point) => DrawState.SamplerStateExt.PointMirror.Value,
			(TextureAddressMode.Mirror, TextureFilter.Linear) => DrawState.SamplerStateExt.LinearMirror.Value,
			(TextureAddressMode.Mirror, TextureFilter.Anisotropic) => DrawState.SamplerStateExt.AnisotropicMirror.Value,
			(_, TextureFilter.Point) => ThrowModeUnimplementedException<SamplerState>(nameof(TextureAddressMode), addressMode),
			(_, TextureFilter.Linear) => ThrowModeUnimplementedException<SamplerState>(nameof(TextureAddressMode), addressMode),
			(_, TextureFilter.Anisotropic) => ThrowModeUnimplementedException<SamplerState>(nameof(TextureAddressMode), addressMode),
			_ => ThrowModeUnimplementedException<SamplerState>(nameof(TextureFilter), filter),
		};
	}

	private static SamplerState GetNewSamplerState(Texture? texture, SamplerState reference) {
		if (!Config.DrawState.IsSetLinear) {
			return reference;
		}

		bool isInternalTexture = texture is InternalTexture2D;
		bool isLighting = !isInternalTexture && texture is XTexture2D tex2d && tex2d.Meta().IsLighting;

		if (!isInternalTexture && !isLighting && !Config.DrawState.IsSetLinearUnresampled) {
			return reference;
		}

		IScalerInfo? scalerInfo = null;
		if (isInternalTexture && texture is ManagedTexture2D managedTexture) {
			scalerInfo = managedTexture.SpriteInstance.ScalerInfo;
		}

		var preferredFilter = scalerInfo?.Filter ?? TextureFilter.Linear;

		return reference.AddressU switch {
			TextureAddressMode.Wrap when reference.AddressV == TextureAddressMode.Wrap => GetSamplerState(
				addressMode: TextureAddressMode.Wrap, filter: preferredFilter
			),
			TextureAddressMode.Border when reference.AddressV == TextureAddressMode.Border => GetSamplerState(
				addressMode: TextureAddressMode.Border, filter: preferredFilter
			),
			TextureAddressMode.Mirror when reference.AddressV == TextureAddressMode.Mirror => GetSamplerState(
				addressMode: TextureAddressMode.Mirror, filter: preferredFilter
			),
			_ => GetSamplerState(addressMode: TextureAddressMode.Clamp, filter: preferredFilter)
		};
	}

	internal readonly record struct States(BlendState? BlendState);

	// Track the batch's base SamplerState across consecutive FlushVertexArray calls within a single
	// SpriteBatch.Begin/End pair so 400 consecutive ManagedTexture2D flushes only bind LinearClamp ONCE
	// instead of flipping PointClamp <-> LinearClamp 800 times per frame.
	[ThreadStatic]
	private static SamplerState? BatchOriginalSamplerState;
	[ThreadStatic]
	private static bool BatchSamplerModified;

	internal static void OnBatchBegin() {
		BatchOriginalSamplerState = null;
		BatchSamplerModified = false;
	}

	internal static void OnBatchEnd(GraphicsDevice? device) {
		if (BatchSamplerModified && BatchOriginalSamplerState is { } original && device?.SamplerStates is not null) {
			if (!ReferenceEquals(device.SamplerStates[0], original)) {
				device.SamplerStates[0] = original;
			}
		}
		BatchOriginalSamplerState = null;
		BatchSamplerModified = false;
	}

	[Harmonize(
		"Microsoft.Xna.Framework.Graphics",
		"Microsoft.Xna.Framework.Graphics.SpriteBatcher",
		"FlushVertexArray",
		Fixation.Prefix,
		PriorityLevel.First,
		platform: Platform.MonoGame
	)]
	public static void OnFlushVertexArray(
		SpriteBatcher __instance,
		int start,
		int end,
		Effect? effect,
		Texture? texture,
		GraphicsDevice? ____device,
		ref States __state
	) {
		if (!Config.IsEnabled || ____device is null) {
			__state = default;
			return;
		}

		BlendState? originalBlendState = null;

		try {
			var samplerStates = ____device.SamplerStates;
			if (samplerStates is not null) {
				var currentState = samplerStates[0] ?? SamplerState.PointClamp;
				var baseState = BatchOriginalSamplerState ?? currentState;
				var desiredState = GetNewSamplerState(texture, baseState);

				if (!ReferenceEquals(desiredState, currentState)) {
					if (BatchOriginalSamplerState is null) {
						BatchOriginalSamplerState = currentState;
					}
					samplerStates[0] = desiredState;
					BatchSamplerModified = true;
				}
			}

			if (Line.HasCreatedTexture && ReferenceEquals(texture, Line.LineTexture.Value)) {
				var currentBlend = ____device.BlendState;
				if (!ReferenceEquals(currentBlend, BlendState.AlphaBlend)) {
					originalBlendState = currentBlend;
					____device.BlendState = BlendState.AlphaBlend;
				}
			}
		}
		catch (Exception ex) {
			ex.PrintError();
		}

		__state = new(originalBlendState);
	}

	[Harmonize(
		"Microsoft.Xna.Framework.Graphics",
		"Microsoft.Xna.Framework.Graphics.SpriteBatcher",
		"FlushVertexArray",
		Fixation.Postfix,
		PriorityLevel.Last,
		platform: Platform.MonoGame
	)]
	public static void OnFlushVertexArray(
		SpriteBatcher __instance,
		int start,
		int end,
		Effect? effect,
		Texture? texture,
		GraphicsDevice? ____device,
		States __state
	) {
		if (__state.BlendState is null || !Config.IsEnabled || ____device is null) {
			return;
		}

		try {
			if (!ReferenceEquals(__state.BlendState, ____device.BlendState)) {
				____device.BlendState = __state.BlendState;
			}
		}
		catch (Exception ex) {
			ex.PrintError();
		}
	}

#if !ANDROID
	private static bool EnsureArrayCapacityEnabled = true;
#endif

	private static FieldInfo? SpriteBatcher__index = typeof(SpriteBatcher).GetField("_index", BindingFlags.NonPublic | BindingFlags.Instance);

	[Harmonize(
		"Microsoft.Xna.Framework.Graphics",
		"Microsoft.Xna.Framework.Graphics.SpriteBatcher",
		"EnsureArrayCapacity",
		Fixation.Prefix,
		PriorityLevel.Last,
		platform: Platform.MonoGame
	)]
	public static bool OnEnsureArrayCapacity(SpriteBatcher __instance, int numBatchItems) {
#if ANDROID
		return true;
#else
		if (!Config.IsEnabled || !EnsureArrayCapacityEnabled) {
			//var field = typeof(SpriteBatcher).GetField("_index", BindingFlags.NonPublic | BindingFlags.Instance);
			//short[] _index = (short[]) field?.GetValue(__instance);
			if (((short[])SpriteBatcher__index?.GetValue(__instance)) == GL.GraphicsDeviceExt.SpriteBatcherValues.Indices16) {
				//field?.SetValue(__instance, null);
				SpriteBatcher__index.SetValue(__instance, null);
			}
			return true;
		}

		try {
			EnsureIndexCapacity(__instance, numBatchItems);
			EnsureVertexCapacity(__instance, numBatchItems);

			return false;
		}
		catch (Exception ex) when (ex is MemberAccessException or InvalidCastException) {
			Debug.Error($"Disabling {nameof(OnEnsureArrayCapacity)} patch", ex);
			EnsureArrayCapacityEnabled = false;

			if (((short[])SpriteBatcher__index?.GetValue(__instance)) == GL.GraphicsDeviceExt.SpriteBatcherValues.Indices16) {
				SpriteBatcher__index?.SetValue(__instance, null);
			}
			return true;
		}
#endif
	}

	[MethodImpl(MethodImplOptions.AggressiveInlining)]
	private static void EnsureIndexCapacity(SpriteBatcher @this, int numBatchItems) {
		SpriteBatcher__index?.SetValue(@this, GL.GraphicsDeviceExt.SpriteBatcherValues.Indices16);
	}

	private static FieldInfo? SpriteBatcher__batcher = typeof(SpriteBatcher).GetField("_batcher", BindingFlags.NonPublic | BindingFlags.Instance);
	private static FieldInfo? SpriteBatcher__vertexArray = typeof(SpriteBatcher).GetField("_vertexArray", BindingFlags.NonPublic | BindingFlags.Instance);

	[MethodImpl(MethodImplOptions.AggressiveInlining)]
	private static void EnsureVertexCapacity(SpriteBatcher @this, int numBatchItems) {
		if (Game1.spriteBatch is null || @this == SpriteBatcher__batcher?.GetValue(Game1.spriteBatch)) {
		//if (Game1.spriteBatch is null || @this == ((dynamic) Game1.spriteBatch)._batcher) {
			numBatchItems = 5461;
		}
		int neededCapacity = (int)((uint)numBatchItems * 4u);

		//var _vertexArrayField = typeof(SpriteBatcher).GetField("_vertexArray", BindingFlags.NonPublic | BindingFlags.Instance);
		//var _vertexArray = _vertexArrayField?.GetValue(@this);

		var _vertexArray = SpriteBatcher__vertexArray?.GetValue(@this);

		if (_vertexArray is null || ((VertexPositionColorTexture[])_vertexArray).Length < neededCapacity) {
			//((dynamic)@this)._vertexArray = GC.AllocateUninitializedArray<VertexPositionColorTexture>(neededCapacity, pinned: true);
			SpriteBatcher__vertexArray?.SetValue(@this, GC.AllocateUninitializedArray<VertexPositionColorTexture>(neededCapacity, pinned: true));
		}
	}
}
