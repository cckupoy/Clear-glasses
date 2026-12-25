using System;
using System.Collections.Generic;
using System.IO;

namespace SpriteMaster;

internal static class DirectoryCleanup {
	internal static void Cleanup(string? rootDirectory = null) {
		var root = !string.IsNullOrEmpty(rootDirectory)
			? rootDirectory
			: Path.GetDirectoryName(typeof(DirectoryCleanup).Assembly.Location);
		if (string.IsNullOrEmpty(root) || !Directory.Exists(root)) {
			Debug.Trace("Could not determine root directory to perform cleanup");
			return;
		}

		HashSet<string> expected = new(StringComparer.OrdinalIgnoreCase){
			"FastExpressionCompiler.LightExpression",
			"libzstd",
			"LinqFasterer",
			"CommunityToolkit.HighPerformance",
			"Pastel",
			"PriorityQueue",
			"ClearGlasses",
			"Tomlyn",
			"ZstdNet"
		};

		foreach (var file in Directory.GetFiles(root)) {
			switch (Path.GetExtension(file).ToLowerInvariant()) {
				case ".dll":
				case ".so":
				case ".dylib":
				case ".pdb":
					break;
				default:
					continue;
			}

			var fileName = Path.GetFileNameWithoutExtension(file);

			if (!expected.Contains(fileName)) {
				Debug.Info($"Removing Outdated File: {Path.GetFileName(file)}");
				try {
					File.Delete(file);
				}
				catch {
					// swallow exceptions
				}
			}
		}
	}
}
