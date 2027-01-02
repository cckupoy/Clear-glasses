using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using SpriteMaster.Configuration;
using System;
using System.Runtime.CompilerServices;

namespace SpriteMaster.Harmonize.Patches.PSpriteBatch;

internal static class Begin {
	private static bool LoggedBeginError = false;

	[Harmonize("Begin", fixation: Harmonize.Fixation.Postfix, priority: Harmonize.PriorityLevel.Last)]
	public static void OnBegin(XSpriteBatch __instance, ref SpriteSortMode sortMode, BlendState? blendState, SamplerState? samplerState, DepthStencilState? depthStencilState, RasterizerState? rasterizerState, Effect? effect, Matrix? transformMatrix) {
		if (!Config.IsEnabled) {
			return;
		}

		/*
		if (sortMode is (SpriteSortMode.Deferred or SpriteSortMode.Immediate)) {
			sortMode = SpriteSortMode.Texture;
		}
		*/

		PlatformRenderBatch.OnBatchBegin();

#if ANDROID
		try {
			DrawState.OnBegin(
				__instance,
				sortMode,
				blendState ?? BlendState.AlphaBlend,
				samplerState ?? SamplerState.PointClamp,
				depthStencilState ?? DepthStencilState.None,
				rasterizerState ?? RasterizerState.CullCounterClockwise,
				effect,
				transformMatrix ?? Matrix.Identity
			);
		}
		catch (Exception ex) {
			if (!LoggedBeginError) {
				LoggedBeginError = true;
				Debug.Error("SpriteBatch.OnBegin failed on Android", ex);
			}
		}
#else
		DrawState.OnBegin(
			__instance,
			sortMode,
			blendState ?? BlendState.AlphaBlend,
			samplerState ?? SamplerState.PointClamp,
			depthStencilState ?? DepthStencilState.None,
			rasterizerState ?? RasterizerState.CullCounterClockwise,
			effect,
			transformMatrix ?? Matrix.Identity
		);
#endif
	}

	[Harmonize("End", fixation: Harmonize.Fixation.Postfix, priority: Harmonize.PriorityLevel.Last)]
	public static void OnEnd(XSpriteBatch __instance) {
		if (!Config.IsEnabled) {
			return;
		}

		PlatformRenderBatch.OnBatchEnd(__instance.GraphicsDevice);
	}
}
