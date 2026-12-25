using Microsoft.Xna.Framework.Graphics;
using System;
using System.Text;

namespace SpriteMaster.Harmonize.Patches.PSpriteBatch.Patch;

internal class DrawString {
#if ANDROID
	private static bool LoggedDrawStringError = false;
#endif
	// public unsafe void DrawString (SpriteFont spriteFont, string text, XVector2 position, XColor color)
	// public unsafe void DrawString (SpriteFont spriteFont, string text, XVector2 position, XColor color, float rotation, XVector2 origin, XVector2 scale, SpriteEffects effects, float layerDepth)
	// public unsafe void DrawString (SpriteFont spriteFont, StringBuilder text, XVector2 position, XColor color)
	// public unsafe void DrawString (SpriteFont spriteFont, StringBuilder text, XVector2 position, XColor color, float rotation, XVector2 origin, XVector2 scale, SpriteEffects effects, float layerDepth)

	[Harmonize("DrawString", priority: Harmonize.PriorityLevel.First)]
	public static bool OnDrawString(XSpriteBatch __instance, SpriteFont spriteFont, string text, XVector2 position, XColor color) {
		__instance.DrawString(
			spriteFont: spriteFont,
			text: text,
			position: position,
			color: color,
			rotation: 0.0f,
			origin: XVector2.Zero,
			scale: XVector2.One,
			effects: SpriteEffects.None,
			layerDepth: 0.0f
		);
		return false;
	}

	[Harmonize("DrawString", priority: Harmonize.PriorityLevel.First)]
	public static bool OnDrawString(XSpriteBatch __instance, SpriteFont spriteFont, StringBuilder text, XVector2 position, XColor color) {
		__instance.DrawString(
			spriteFont: spriteFont,
			text: text,
			position: position,
			color: color,
			rotation: 0.0f,
			origin: XVector2.Zero,
			scale: XVector2.One,
			effects: SpriteEffects.None,
			layerDepth: 0.0f
		);
		return false;
	}

	[Harmonize("DrawString", priority: Harmonize.PriorityLevel.Last)]
	public static bool OnDrawString(
		XSpriteBatch __instance,
		SpriteFont spriteFont,
		string text,
		XVector2 position,
		XColor color,
		float rotation,
		XVector2 origin,
		XVector2 scale,
		SpriteEffects effects,
		float layerDepth
	) {
#if ANDROID
		try {
			return Core.OnDrawStringImpl.DrawString(
				__instance,
				spriteFont,
				text,
				position,
				color,
				rotation,
				origin,
				scale,
				effects,
				layerDepth
			);
		}
		catch (Exception ex) {
			if (!LoggedDrawStringError) {
				LoggedDrawStringError = true;
				Debug.Error("SpriteBatch.OnDrawString(string) failed on Android", ex);
			}
			return true;
		}
#else
		return Core.OnDrawStringImpl.DrawString(
			__instance,
			spriteFont,
			text,
			position,
			color,
			rotation,
			origin,
			scale,
			effects,
			layerDepth
		);
#endif
	}

	[Harmonize("DrawString", priority: Harmonize.PriorityLevel.Last)]
	public static bool OnDrawString(
		XSpriteBatch __instance,
		SpriteFont spriteFont,
		StringBuilder text,
		XVector2 position,
		XColor color,
		float rotation,
		XVector2 origin,
		XVector2 scale,
		SpriteEffects effects,
		float layerDepth
	) {
#if ANDROID
		try {
			return Core.OnDrawStringImpl.DrawString(
				__instance,
				spriteFont,
				text,
				position,
				color,
				rotation,
				origin,
				scale,
				effects,
				layerDepth
			);
		}
		catch (Exception ex) {
			if (!LoggedDrawStringError) {
				LoggedDrawStringError = true;
				Debug.Error("SpriteBatch.OnDrawString(StringBuilder) failed on Android", ex);
			}
			return true;
		}
#else
		return Core.OnDrawStringImpl.DrawString(
			__instance,
			spriteFont,
			text,
			position,
			color,
			rotation,
			origin,
			scale,
			effects,
			layerDepth
		);
#endif
	}
}
