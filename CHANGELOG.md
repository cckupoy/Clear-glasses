# Changelog — CrystalGlass (AetherWorks)

Semua perubahan penting pada proyek **CrystalGlass** (Android & PC) dicatat di dokumen ini.

## [2.2.1] - 2027-01-02

### Hotfix Anti-Stutter Android (Adreno / MonoGLES)
- **Hapus Flip `SamplerStates[0]` per Flush (`PlatformRenderBatch.cs`, `Begin.cs`)**: Menghilangkan 800–1.600× pergantian `PointClamp ↔ LinearClamp` per frame yang sebelumnya memicu ribuan panggilan driver `glTexParameteri` pada GPU mobile; `SamplerState` kini hanya diubah saat perlu dan dipulihkan sekali di `SpriteBatch.End()`.
- **Cache `IsLighting` & Guard `LineTexture` (`Texture2DMeta.cs`, `Line.cs`)**: Menghindari panggilan `NormalizedName().StartsWith(...)` per batch flush dan akses `Lazy<Texture2D>` sebelum garis pernah dibuat; `UpdateLastAccess()` kini melakukan early-return per frame agar tidak menjalankan ribuan `Interlocked.Exchange` tiap frame.
- **Hot-Path Lock-Free (`Metadata.cs`, `Draw.cs`, `DrawMulti.cs`, `OnDrawImpl.cs`)**:
  - Mengganti `ThreadLocal<CacheElement>` + `ReaderWriterLockSlim` + `WeakReference` di `Metadata.cs` menjadi cache MRU 8-slot `[ThreadStatic]` lock-free berbasis atomic generation.
  - Mengganti `ThreadLocal<bool> IsReverse` dan `ThreadLocal<Stopwatch>` menjadi `[ThreadStatic]`.
  - Menambahkan fast-path `ManagedTexture2D` di `OnDraw(Vector2)` sebelum `GetDrawParameters(...)`.
- **Batasi GPU Readback `glReadPixels` (`ManagedSpriteInstance.cs`)**: Membatasi maksimal **1 uncached `glReadPixels` FBO readback per frame** di Android serta memberlakukan frame-budget guard (dengan 2-frame starvation guard) sebelum memanggil `GetData()`.
- **Perbaikan Freeze GC & Warp di Android (`Monitor.cs`, `DrawState.cs`, `SpriteMaster.cs`, `Config.cs`)**:
  - Memperbaiki false-trigger *memory pressure loop* pada Mono Android (ketika `TotalAvailableMemoryBytes` terbaca kecil ~169 MiB) dengan membatasi headroom target ke `available / 8`, menaikkan cooldown purge ke 15 detik, membatasi purge per siklus maks 32 MiB, serta mengganti blocking compacting GC di render thread & transisi hari menjadi non-blocking background GC.
  - Menonaktifkan `FlushSynchronizedTasksOnWarp` dan GC pada `OnWarp` secara default di Android agar pindah map (mis. Mine ↔ Mountain) tidak patah-patah.
  - Menyetel profil Android `Auto (Performance)` dengan `Padding = false` (menghindari 3-lapis Harmony re-dispatch per tile peta), `ResidentCache = 64 MiB`, dan `MaxDispatchesPerFrame = 2` (`1` pada `Lite`).
- **Optimasi `Resampler.ApplyFilters`**: Menambahkan early-return ketika saturasi, brightness, dan temperatur bernilai netral.

## [2.2.0] - 2027-01-02

### Performa & Anti-Stutter (Android & PC)
- **Hentikan Spin-Loop CPU 100% (`Monitor.cs`)**: Menonaktifkan thread `GC.RegisterForFullGCNotification` pada build Android/Mono dan menambahkan deteksi `SustainedLowLatency` / `PlatformNotSupportedException` dengan backoff di PC. Memperbaiki `HardPurgeMethod.Invoke` agar memanggil `Manager.HardPurge` dengan benar.
- **Optimasi Hot-Path per `SpriteBatch.Draw` & `SpriteBatch.Begin`**:
  - Menambahkan `Texture2DMeta.CachedNormalizedName` dan mengganti `EnterUpgradeableReadLock` + `string.Replace()` per draw call di `SpriteMap.TryGet` menjadi fast-path `Read` lock.
  - Mengganti cache 1-slot + `lock` di `Core/Support.cs` dengan cache MRU 8-slot lock-free per thread (`[ThreadStatic]`) berbasis atomic generation.
  - Menghilangkan lookup ganda antara `OnDrawFirst` dan `OnDraw` ketika sprite belum siap.
  - Menambahkan early-return per frame di `ManagedSpriteInstance.UpdateReferenceFrame()` serta sinkronisasi `lock (RecentAccessList)` yang konsisten untuk mencegah race condition.
  - Menghindari alokasi `RenderTargetBinding[]` di `DrawState.OnBegin()` ketika `device.RenderTargetCount == 0`.
- **Perbaikan `TexelTimer` & Anti-Spike Upload Scheduler**:
  - Memperbaiki bug 4× unit mismatch (`SizeBytes` vs `source.Area`) di `ManagedSpriteInstance` yang sebelumnya memicu ratusan ribu false stalls.
  - Mengganti kalkulasi `TexelTimer` menjadi Exponential Moving Average (EMA) lock-free berbasis `double` yang bebas overflow dan adaptif terhadap thermal throttling Android.
  - Mengoptimalkan dedup `SynchronizedTaskScheduler.QueueTask` dari O(N²) menjadi O(1) dictionary lookup dengan lazy skip, menghapus alokasi `GetRange`, serta menambahkan anti-spike upload guard & cap per frame (maks 4 upload / 4 MiB / 5 ms di Android dengan starvation guard).
- **Zero-Copy Upload & Pengurangan Fragmentasi POH Android**:
  - Output `Color8` kini menggunakan backing `byte[]` (unpinned di Android ketika direct OpenGL nonaktif) dan `ManagedTexture2D` mengunggah langsung via `SetData` tanpa alokasi `ToArray()` ekstra di main thread.
  - `FileCache.Fetch` mengembalikan `byte[]?` langsung tanpa salinan ekstra di `Resampler`.

### RAM, Disk Cache & Pipeline Resampling
- **Batas RAM Dinamis Sesuai Performance Profile**: Menambahkan `SetMaxSize()` pada `AbstractObjectCache` / `ObjectCache` / `ResidentCache` / `SuspendedSpriteCache` dan memanggilnya dari `Config.Performance.ApplyProfile()` agar profil `Lite` / `Performance` / `Balanced` / `Quality` langsung menerapkan batas memori dan melakukan trim. Memperbaiki bug tanda terbalik pada perhitungan bytes yang di-purge di `ObjectCache.OnPurgeSoft`.
- **Perbaikan `FileCache`**: Menghapus memory leak permanen di `SavingMap`, menghilangkan salinan buffer saat `Compression.Algorithm.None`, serta menambahkan runtime pruning berkala agar disk cache tidak melampaui batas `MaxSize`.
- **Efisiensi CPU & GC di Resampler**:
  - Menghapus dead loop O(W×H) `numSamples` di `Analysis.AnalyzeLegacy`.
  - Menggabungkan `TrimExcessTransparency` dari 4 pass menjadi 1 pass row-major yang cache-friendly.
  - Menggunakan `ArrayPool<Color16>.Shared` untuk buffer sementara `Color16` di `Resampler.CreateNewTexture` guna menekan LOH allocation & GC pause.

## [2.1.0] - 2026-12-31
- Menambahkan profil performa **Lite** untuk perangkat mobile dengan RAM terbatas dan konsumsi baterai rendah.
- Menambahkan frame budget circuit breaker & dispatch throttling per frame.
- Memperbaiki urutan kalkulasi `ConfigHash` serta peringatan compiler pada build Android.

## [2.0.0] - 2026-12-31
- Rebrand penuh ke **CrystalGlass** oleh **AetherWorks** (Android & PC, minimal SMAPI 4.3.0).
- Menambahkan engine anti-stutter (`RealFrameStopwatch`), adaptive worker threads, disk cache terkompresi, Performance Profile di GMCM, serta Debug Mode & Diagnostics telemetry.
