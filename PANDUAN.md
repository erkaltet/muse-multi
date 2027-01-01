# MuseMulti v3.1 — panduan pakai singkat

MuseMulti adalah app Windows untuk menjalankan banyak akun Muse sebagai "karyawan"
(identity, memory, skills per karyawan), diberi tugas lewat UI, MCP, REST, atau CLI.
Basisnya Muse4AI (MIT, © Andrew Babo — lihat `LICENSE` dan `desktop/LICENSES/muse4ai-MIT.txt`),
ditambah punya kita:

- **Satu VPN WARP bersama, wajib.** Semua akun lewat tunnel yang sama (wireproxy bawaan).
  VPN belum terverifikasi (`warp=on/plus`) = akun dan job berhenti, tidak pernah bocor direct.
  Tidak ada proxy per akun, tidak ada mode direct.
- **Auto-approve semua tombol**, default ON untuk akun warga. Matikan per akun di kartu akun
  (untuk akun utama/non-warga), atau global di Settings › VPN.
- **Broadcast**: satu tugas ke banyak karyawan sekaligus (tombol Giao việc → centang broadcast,
  `{nama}` jadi nama tiap karyawan).
- Hide-email (blur email di halaman Muse), export CSV akun.
- **Bahasa Indonesia** jadi bahasa utama antarmuka (ganti di pemilih bahasa bila mau).
- **Tema**: Gelap Succubus (bawaan), Terang, atau Ikut Windows — pilih di Pengaturan.
- **Update otomatis** (default nyala, saklar di Pengaturan › Tentang): cek rilis repo publik saat
  app dibuka dan tiap 12 jam, unduh + verifikasi SHA-256 di latar belakang, pasang + restart hanya
  saat tidak ada tugas berjalan; ada pemberitahuan sebelum restart dan changelog sesudahnya.
  Token GitHub tidak diperlukan. Mati = manual sepenuhnya (tombol cek/unduh tetap ada).
- Updater upstream dimatikan: app ini tidak akan tertimpa update Muse4AI.
- API/tunnel remote default mati sampai kamu menyalakannya di Settings › API & agent.

## Tes pertama (satu akun warga dulu)

1. Download `MuseMulti-portable-3.1.0.zip` dari Release repo ini, ekstrak, jalankan
   `install.ps1` (klik kanan → Run with PowerShell) atau ikuti `README-install.txt` di dalam zip.
   App belum ditandatangani (unsigned): Windows SmartScreen → **More info → Run anyway**.
2. Buka MuseMulti. Tunggu **Pengaturan › VPN** hijau ("VPN aktif").
   Kalau merah: klik **Nyalakan ulang VPN**, kalau masih gagal **Daftarkan ulang VPN**,
   lalu **Salin log VPN** dan kirim log-nya untuk didiagnosis.
   Izinkan MuseMulti/wireproxy di Windows Firewall bila diminta.
3. **Accounts › Thêm tài khoản**: beri nama `muse2`, login akun warga muse2 saja dulu.
   Jangan login akun utama/tim.
4. **Employees › Tạo nhân viên**: buat employee `muse2` dari akun itu.
5. Tes assign dari UI: **Giao việc** ke muse2 dengan tugas teks sederhana dulu (bukan generate).
   Kalau jawaban balik, jalur tugas jalan.
6. Baru tes generate **satu clip** (butuh izin generate per generate): assign tugas video
   pendek ke muse2, atau lewat API `muse_generate`. Ini tes penentu apakah tugas dari app
   lolos 403 generate terjadwal yang menimpa cron/hook warga.
7. Untuk assign dari jauh: Settings › API & agent → nyalakan API, buat API key scope
   `generate` (atau `staff` bila perlu kelola karyawan), nyalakan tunnel, lalu kirim alamat
   tunnel + key ke Ein lewat jalur aman pilihanmu. Jangan tempel key di chat tim/repo.

## Catatan

- PC harus nyala dan app terbuka supaya tugas jalan. Kuota tiap akun tetap berlaku.
- Data app di `%APPDATA%\MuseMulti` (store, login, log VPN, log auto-approve).
- Auto-approve hanya menyentuh halaman muse.ai, hanya tombol berlabel approve/allow/setujui/izinkan.
- Kalau VPN mati di tengah jalan, job berhenti di antrean (tidak bocor direct); nyalakan lagi
  VPN-nya dan job lanjut.
