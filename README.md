# MuseMulti

App Windows multi-akun Muse untuk pemakaian sendiri: tiap akun jadi karyawan dengan
identity/memory/skills, diberi tugas lewat UI, MCP, REST, atau CLI (`musemulti`),
termasuk generate gambar/video. Satu VPN WARP bersama yang wajib untuk semua akun
(leak guard fail-closed), auto-approve semua tombol default ON untuk akun warga,
broadcast tugas ke banyak karyawan.

v3.1: antarmuka Bahasa Indonesia (bahasa utama; Inggris/Vietnam/中文/日本語 tetap bisa dipilih)
dan tema Gelap Succubus (hitam plum + pink magenta, bawaan), Terang, atau Ikut Windows.

Basis: [Muse4AI](https://github.com/andrew-babo/muse4ai) (MIT, © 2026 Andrew Babo) —
lisensi di `LICENSE` dan `desktop/LICENSES/muse4ai-MIT.txt`. Repo ini publik;
riwayat v2.2.1 (webview multi-akun) tetap ada di git history dan tag/release lama.

Panduan pakai Bahasa Indonesia: [PANDUAN.md](PANDUAN.md)

## Build

```bash
cd desktop
npm ci
npm run typecheck
npm test
npm run package:win   # -> desktop/release/MuseMulti-portable-<version>.zip (unsigned)
```

Release Windows dibangun GitHub Actions dari tag `v*` (lihat `.github/workflows/build-windows.yml`).

Update otomatis (default nyala, saklar di Pengaturan › Tentang): app mengecek rilis repo publik ini
saat dibuka dan tiap 12 jam, mengunduh + verifikasi SHA-256 di latar belakang, lalu memasang dan
restart hanya saat tidak ada tugas berjalan. Token GitHub tidak diperlukan; cek/pasang manual tetap ada.
