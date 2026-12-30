using Microsoft.Xna.Framework.Graphics;
using System;
using System.Diagnostics.CodeAnalysis;
using static SpriteMaster.Harmonize.Harmonize;

namespace SpriteMaster.Harmonize.Patches;

[SuppressMessage("Code Quality", "IDE0051:Remove unused private members", Justification = "Harmony")]
[SuppressMessage("Style", "IDE0060:Remove unused parameter", Justification = "Harmony")]
internal static class PGraphicsDevice {
#if ANDROID
	private static bool LoggedPresentError = false;
#endif

	#region Present

	//[Harmonize("Present", fixation: Harmonize.Fixation.Postfix, priority: PriorityLevel.Last, critical: false)]
	//internal static void PresentPost(GraphicsDevice __instance, XRectangle? sourceRectangle, XRectangle? destinationRectangle, IntPtr overrideWindowHandle) => DrawState.OnPresentPost();

	[Harmonize("Present", fixation: Fixation.Prefix, priority: PriorityLevel.Last)]
	public static void PresentPre(GraphicsDevice __instance) {
#if ANDROID
		try {
			DrawState.OnPresent();
		}
		catch (Exception ex) {
			if (!LoggedPresentError) {
				LoggedPresentError = true;
				ModDiagnostics.RecordError("PresentPre", ex);
				Debug.Error("GraphicsDevice.PresentPre failed on Android", ex);
			}
		}
#else
		DrawState.OnPresent();
#endif
	}

	[Harmonize("Present", fixation: Fixation.Postfix, priority: PriorityLevel.Last)]
	public static void PresentPost(GraphicsDevice __instance) {
#if ANDROID
		try {
			DrawState.OnPresentPost();
		}
		catch (Exception ex) {
			if (!LoggedPresentError) {
				LoggedPresentError = true;
				ModDiagnostics.RecordError("PresentPost", ex);
				Debug.Error("GraphicsDevice.PresentPost failed on Android", ex);
			}
		}
#else
		DrawState.OnPresentPost();
#endif
	}

	#endregion

	[Harmonize(typeof(Microsoft.Xna.Framework.Game), "BeginDraw", fixation: Fixation.Prefix, priority: PriorityLevel.First)]
	public static void OnBeginDraw(Microsoft.Xna.Framework.Game __instance) {
#if ANDROID
		try {
			DrawState.OnBeginDraw();
		}
		catch (Exception ex) {
			if (!LoggedPresentError) {
				LoggedPresentError = true;
				ModDiagnostics.RecordError("OnBeginDraw", ex);
				Debug.Error("Game.OnBeginDraw failed on Android", ex);
			}
		}
#else
		DrawState.OnBeginDraw();
#endif
	}

	#region Reset

	[Harmonize("Reset", fixation: Fixation.Postfix, priority: PriorityLevel.Last)]
	public static void OnResetPost(GraphicsDevice __instance) {
#if ANDROID
		try {
			DrawState.OnPresentPost();
		}
		catch (Exception ex) {
			if (!LoggedPresentError) {
				LoggedPresentError = true;
				ModDiagnostics.RecordError("OnResetPost", ex);
				Debug.Error("GraphicsDevice.OnResetPost failed on Android", ex);
			}
		}
#else
		DrawState.OnPresentPost();
#endif
	}

	#endregion

	[Harmonize("SetVertexAttributeArray", fixation: Fixation.Prefix, priority: PriorityLevel.Last)]
	public static bool OnSetVertexAttributeArray(GraphicsDevice __instance, bool[] attrs) {
#if ANDROID
		return true;
#else
		if (!Configuration.Config.Extras.OpenGL.Enabled) {
			return true;
		}

		return !GL.GraphicsDeviceExt.SetVertexAttributeArray(
			__instance,
			attrs
		);
#endif
	}

	#region OnPlatformDrawUserIndexedPrimitives

	[Harmonize(
		"PlatformDrawUserIndexedPrimitives",
		Fixation.Prefix,
		PriorityLevel.Last,
		generic: Generic.GfxVertex
	)]
	public static unsafe bool OnDrawUserIndexedPrimitives<T>(
		GraphicsDevice __instance,
		PrimitiveType primitiveType,
		T[] vertexData,
		int vertexOffset,
		int numVertices,
		short[] indexData,
		int indexOffset,
		int primitiveCount,
		VertexDeclaration vertexDeclaration
	) where T : unmanaged {
#if ANDROID
		return true;
#else
		return !GL.GraphicsDeviceExt.DrawUserIndexedPrimitives(
			__instance,
			primitiveType,
			vertexData,
			vertexOffset,
			numVertices,
			indexData,
			indexOffset,
			primitiveCount,
			vertexDeclaration
		);
#endif
	}

	[Harmonize(
		"PlatformDrawUserIndexedPrimitives",
		Fixation.Prefix,
		PriorityLevel.Last,
		generic: Generic.GfxVertex
	)]
	public static unsafe bool OnDrawUserIndexedPrimitives<T>(
		GraphicsDevice __instance,
		PrimitiveType primitiveType,
		T[] vertexData,
		int vertexOffset,
		int numVertices,
		int[] indexData,
		int indexOffset,
		int primitiveCount,
		VertexDeclaration vertexDeclaration
	) where T : unmanaged {
#if ANDROID
		return true;
#else
		return !GL.GraphicsDeviceExt.DrawUserIndexedPrimitives(
			__instance,
			primitiveType,
			vertexData,
			vertexOffset,
			numVertices,
			indexData,
			indexOffset,
			primitiveCount,
			vertexDeclaration
		);
#endif
	}

	#endregion
}
