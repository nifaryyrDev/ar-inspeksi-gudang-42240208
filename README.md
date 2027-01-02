# AR Inspeksi Gudang & Stok Rak Logistik (Topik #12)

Mini Projek **Augmented Reality Advanced (RKK-0601)**  
STMIK IKMI Cirebon • Prodi S1 Rekayasa Perangkat Lunak  
Dosen Pengampu: Rosidin, S.Kom., M.Kom.

## Identitas Mahasiswa
- **Nama:** Nifary Yunus Rahman
- **NIM:** 42240208
- **Kelas:** 5B-2024
- **Topik Studi Kasus:** #12 — AR Inspeksi Gudang & Stok Rak Logistik (*Logistik / Supply Chain*)
- **Engine:** PlayCanvas.com (JavaScript WebAR — *Transparent Canvas* + *WebRTC* & *Mode 3D Orbit Fallback*)
- **Repositori:** https://github.com/nifaryyrDev/ar-inspeksi-gudang-42240208

## Fitur Utama
- **Miniatur Rak Gudang 3D Ringan (< 5 MB):** Rak 3 tingkat (6 slot: `Box_A1`–`Box_C2`) dibangun otomatis dari primitif ringan PlayCanvas (atau otomatis menggunakan entitas `Box_A1`–`Box_C2` yang sudah ada di scene).
- **Integrasi Cloud JSON (`stok_gudang.json`) & Offline Cache:** Mengambil data `Gudang Logistik STMIK` secara dinamis dengan fallback `localStorage` dan snapshot lokal, serta mengubah warna box otomatis:
  - **Hijau:** `Tersedia`
  - **Oranye/Kuning:** `Menipis`
  - **Merah:** `Habis`
- **Interaksi Tap/Sentuh (Raycast 3D):** Menyentuh box menampilkan kartu detail nama barang, kode rak, jumlah stok, dan status, dilengkapi highlight box dan efek nada ringan (Web Audio API).
- **HUD Atas:** Menampilkan Nama & NIM (`Nifary Yunus Rahman (42240208)`), FPS & Min FPS *counter*, status koneksi data (`ONLINE` / `OFFLINE CACHE`), serta ringkasan kapasitas rak (`6/6 Slot`, total unit, dan jumlah status stok).
- **Tombol Bawah (*Thumb Zone*):**
  - **Kamera AR (WebRTC) ↔ Mode 3D Orbit:** Toggle kamera belakang *WebRTC* dengan *Transparent Canvas* atau *Mode 3D Orbit Fallback* (otomatis menghentikan track kamera saat Orbit aktif, mendukung geser putar dan zoom).
  - **Refresh JSON:** Sinkronisasi ulang `stok_gudang.json` secara manual.
  - **Simulasi Offline:** Uji fallback *Offline Cache* tanpa memutus jaringan.
  - **Reset View:** Mengembalikan posisi sudut pandang rak ke tengah.

## Struktur File
- `warehouseAR.js` — Skrip utama PlayCanvas (`WarehouseAR`: pembangun rak 3D primitif, fetch Cloud JSON + Offline Cache, pewarnaan otomatis, tap raycast, HUD atas, tombol *Thumb Zone*, & *WebRTC/3D Orbit fallback*)
- `stok_gudang.json` — Data stok 6 slot rak (`Box_A1`–`Box_C2`) untuk `Gudang Logistik STMIK`
- `README.md` — Dokumentasi projek

## Cara Pasang Singkat di PlayCanvas
1. Buka **Settings → Rendering**, lalu centang **Transparent Canvas**.
2. Upload `warehouseAR.js` ke folder Assets PlayCanvas dan klik **Parse**.
3. Pasang script `warehouseAR` pada entity **Camera** di Hierarchy.
4. Pastikan attribute `cloudJsonUrl` mengarah ke Raw URL `stok_gudang.json` (repo GitHub berstatus Public, tanpa token rahasia).

## Tautan Publik
- **PlayCanvas Link:** `[TEMPEL LINK playcanv.as/p/... DI SINI SETELAH PUBLISH]`
- **Video Demo (30–60 detik):** `[TEMPEL LINK VIDEO DEMO DI SINI]`
