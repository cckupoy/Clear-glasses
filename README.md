# SpriteMaster - Stardew Valley Mod (SMAPI / Harmony)

Stardew Valley mod that resamples all sprites using the [xBRZ resizing algorithm](https://en.wikipedia.org/wiki/Pixel-art_scaling_algorithms#xBR_family).

Compatible with almost any content-modifying mod.

## Requirements
* [Visual Studio 2022](https://visualstudio.microsoft.com/vs/)
* Windows 10 or higher

## Credit
* Platonymous - ScaledTexture2D and SpriteBatchFix Harmony patch classes - [PyTK mod](https://github.com/Platonymous/Stardew-Valley-Mods/blob/master/PyTK)
* Pathoschild - General help with SMAPI on Discord
* MiYanni - [Original xBRZ.NET implementation](https://github.com/MiYanni/xBRZ.NET)
* ninthworld - [Original HDTexture mod](https://github.com/ninthworld/HDSprites) that inspired this and was originally based upon

## Android Build (GitHub Actions)
This fork includes experimental **SMAPI Android** build support requiring **SMAPI v4.3.0 or newer** (`MinimumApiVersion: "4.3.0"` in `SpriteMaster/manifest.json`).

### Cara Build & Unduh dari Release
1. Push perubahan ini ke branch `main`/`master` atau buat tag (contoh: `v0.2.5`), atau jalankan manual lewat tab **Actions → Build Clear Glasses (Android) → Run workflow**.
2. Workflow `.github/workflows/build.yml` akan:
   - Mengekstrak assembly game dari `refs/libassemblies.arm64-v8a.blob.so` menggunakan `scripts/extract_android_refs.py`.
   - Mem-build `ClearGlasses.dll` dengan .NET 9 (`-p:BuildAndroid=true`).
   - Membungkus `ClearGlasses-Android-<version>.zip` dan mempublikasikannya otomatis ke halaman **Releases** repository GitHub.
3. Ekstrak folder `ClearGlasses` dari file zip Release ke `StardewValley/Mods/`.

> **Catatan:** Karena mod ini mengaitkan internal MonoGame/OpenGL secara mendalam, build ini masih bersifat eksperimental dan perlu diuji langsung di SMAPI Android. Jika terjadi error saat build atau saat dijalankan, periksa log GitHub Actions atau log SMAPI.
