# MuseMulti v2.2.1 — webview multi-akun (Windows portable)

Satu jendela, banyak akun, sesi login terpisah per akun, dan **satu jaringan
bersama untuk semua akun** (bukan proxy per akun).

## Fitur v2.2.1
- **Auto-approve SEMUA tombol approval, default ON** (keputusan eksplisit
  Fide setelah diperingatkan dan ditawari versi terbatas): tiap 3 detik,
  tiap akun yang bangun di halaman muse.ai, tombol berlabel
  Approve/Allow/Setujui/Izinkan (dan variannya) yang terlihat diklik
  otomatis — **termasuk kartu pembayaran, izin akses, hapus, dan kirim
  keluar**. Tidak ada denylist kategori kartu. Saklar utama global +
  saklar per akun (panel Auto-approve); mematikan global menghentikan
  semuanya seketika. Hanya origin muse.ai yang disentuh (bukan halaman
  login Meta/Facebook, bukan URL custom/provider), satu klik per siklus
  per akun, elemen yang sudah diklik ditandai, dan tombol tak terkait
  (Send/Delete/Pay/Continue/Login) tidak diklik. Log lokal di data
  aplikasi (maks. 500 entri, rotasi; bisa dilihat/dihapus di UI) —
  tidak ikut backup/WebDAV, tidak dikirim ke webhook. Akun auto-approve
  ON dikecualikan dari DeepSleep otomatis supaya tetap bisa approve
  (konsekuensinya tetap bangun/makan RAM); tidur manual tetap bisa dan
  menghentikan auto-approve akun itu sampai dibangunkan. Otomasi DOM
  ini rapuh kalau muse.ai mengganti label/tata letak tombolnya.
- **Broadcast Perintah** (baru di v2.2): centang penerima (atau pilih
  favorit / yang bangun / semua), satu prompt dengan placeholder
  `{nama}`, template prompt tersimpan (ikut backup terenkripsi), satu
  konfirmasi berisi daftar penerima + pratinjau, lalu jalan sendiri:
  penerima dimulai bergiliran 2,5 detik, maks. 4 bersamaan, penerima
  tidur bisa dibangunkan (toggle, default nyala), status per akun
  terkirim/gagal + alasan, tombol Stop di tengah jalan. Mekaniknya
  otomasi DOM di muse.ai saja: teks disisipkan ke composer (cara
  React), tombol Send diklik. Gagal sebelum Send terklik di-retry 1x
  setelah jeda; yang sudah terklik tidak di-retry agar tidak dobel.
  Composer berisi draft tidak ditimpa (akun itu gagal dengan alasan).
  Log broadcast lokal (maks. 200 entri, rotasi) — tidak ikut
  backup/WebDAV/webhook. Broadcast + auto-approve = warga kerja tanpa
  ditungguin, tapi kuota terbakar per penerima dan otomasi kirim ke
  banyak akun berisiko pembatasan; konteksnya akun warga saja.
  Otomasi DOM ini rapuh kalau muse.ai berubah.
- **Organisasi akun**: label/tag, favorit (bintang, selalu di atas),
  catatan bebas per akun, kotak cari/filter (nama/label/catatan),
  urutan favorit dulu lalu urutan manual. Ikut backup terenkripsi.
- **Badge sesi kedaluwarsa**: kartu akun ditandai kalau sesi login tidak
  ada atau halaman akun sedang di halaman login/auth; hilang sendiri
  saat sesi ada lagi. Pemeriksaan boolean/host saja, nilai cookie
  tidak pernah dibaca ke UI/log/ekspor.
- **Panel kesehatan + ekspor CSV**: Audit Semua kini juga mengekspor
  CSV (akun, label, favorit, bangun/tidur, sesi, auto-approve,
  total/terakhir auto-approve, status/negara jaringan bersama).
  Tetap tanpa data kuota — tidak ada API native/internal yang dipanggil.
- **Anti-tertukar identitas**: nama akun aktif tampil besar di topbar
  dengan warna khas per akun (deterministik dari id akun), kartu akun
  juga bertepi warna yang sama.
- **Sembunyikan email** (toggle, default OFF): email di halaman
  muse.ai diburamkan untuk rekam layar, diterapkan ulang tiap
  navigasi. Email tidak dibaca keluar/disimpan; rapuh terhadap
  perubahan tampilan muse.ai.
- **Aksi massal + shortcut**: Bangunkan semua / Tidurkan semua
  (dengan peringatan kalau akun auto-approve ikut tidur) / Reload
  semua yang bangun. Ctrl+1..9 pindah ke akun terlihat urutan itu,
  Ctrl+Tab akun berikutnya.
- **Multi-akun terisolasi** + tambah akun 1-klik + tambah massal
  (nama berurutan Muse5, Muse6, ...). Ini hanya membuat kartu/sesi lokal;
  akun Muse-nya sendiri tetap dibuat/login manual.
- **Jaringan bersama**: VPN bawaan WARP (default, wireproxy tertanam),
  Langsung, WARP lokal, atau satu Proxy bersama (host:port, HTTP/SOCKS5,
  tanpa username/password tersimpan). Konfigurasi v1 dimigrasikan otomatis;
  id akun dipertahankan sehingga sesi login lama tetap hidup.
- **Leak guard fail-closed**: kapsul status + negara keluar, dicek berkala
  (3 menit) dan manual. Kalau VPN/proxy gagal, halaman akun diblokir dan
  tidak pernah diam-diam dialihkan ke koneksi langsung.
- **VPN bawaan terverifikasi + diagnostik (v2.2.1)**: setelah perbaikan
  kegagalan `ERR_PROXY_CONNECTION_FAILED` di Windows Fide, VPN hanya
  dinyatakan nyala setelah trafik terbukti lewat tunnel (trace Cloudflare
  diambil lewat SOCKS5 tunnel itu sendiri, bukan sekadar port lokal
  mendengarkan). Kalau handshake gagal, endpoint/port WARP alternatif
  dicoba bergiliran (host yang sama di port UDP 500/1701/4500/4443/8443,
  lalu IP anycast 162.159.192.1, 162.159.193.1, 188.114.96.1,
  188.114.97.1) dan endpoint yang berhasil diingat untuk start berikutnya.
  Output wireproxy dicatat ke `vpn.log` di data aplikasi (rotasi maks.
  256 KB, kunci privat tidak pernah dicatat) dan bisa dilihat/disalin dari
  panel Jaringan bersama. Tombol **Daftar ulang VPN** menghapus identitas
  WARP gratis yang tersimpan dan mendaftar ulang (akun/login tidak
  disentuh). Kolom tipe/endpoint proxy hanya tampil di mode Proxy bersama
  — VPN bawaan dan Langsung tidak perlu isi proxy apa pun.
- **DeepSleep**: akun idle ditidurkan otomatis (default 15 menit, bisa
  diubah, 0 = jangan pernah), tombol Tidurkan/Bangunkan per akun, akun
  aktif tidak pernah ditidurkan otomatis. Sesi login tetap tersimpan.
  Akun auto-approve ON dikecualikan dari DeepSleep otomatis.
- **Audit Semua**: bangun/tidur, ada/tidaknya sesi login (boolean saja,
  nilai cookie tidak pernah dibaca/ditampilkan), host/judul halaman,
  status jaringan bersama, dan status/total/terakhir auto-approve per
  akun. Bisa diekspor ke JSON/teks. Tanpa klaim kuota.
- **Preset halaman awal** per entri: Muse, Gemini, ChatGPT, atau Custom
  URL (https, tanpa token/password di URL) — halaman Bridge/Tavern/group
  room tinggal jadi entri terisolasi lain.
- **Unduhan per akun**: `Downloads/MuseMulti/<nama-akun>/`, nama file
  anti-tabrakan.
- **Backup terenkripsi** AES-256-GCM + passphrase (scrypt): ekspor/impor
  file, atau upload/download WebDAV (kredensial WebDAV hanya dipakai saat
  itu juga, tidak disimpan). Backup berisi daftar akun (termasuk label/favorit/catatan) +
  template broadcast + jaringan bersama + saklar saja — tanpa
  cookie/password/sesi dan tanpa log auto-approve/broadcast.
- **Webhook keluar (opsional)**: event audit selesai / jaringan mati,
  berisi hitungan & status saja. Tidak ada server masuk (SSE) karena itu
  permukaan serangan yang tidak perlu di aplikasi desktop ini.

## Sengaja TIDAK termasuk (dan kenapa)
- **Auto-create akun Muse 1-klik** — pembuatan akun tetap kena email,
  verifikasi, dan risiko pembatasan; aplikasi ini tidak membuatnya.
- **Protokol native / cabut token sesi** — tidak ada API publik Muse untuk
  itu; membongkar protokol internal rapuh dan berisiko akun kena batasi.
  Webview halaman resmi adalah jalur amannya.
- **Group-room relay transkrip** — broadcast di atas mengirim perintah
  yang sama ke banyak akun; aplikasi tidak menyalin balasan antar akun
  jadi transkrip grup pura-pura, dan tidak memanen media massal.
- **Social media auto-publish hub** — tiap platform punya izin/review
  sendiri; tidak dijanjikan di sini.
- **Proxy/region per akun & node sing-box per akun** — keputusan Fide:
  satu jaringan bersama untuk semua akun.

## Build dari source & rilis (GitHub Actions)

Repo privat `erkaltet/muse-multi`. Build Windows dilakukan GitHub
Actions (`.github/workflows/build-windows.yml`, runner `windows-latest`,
Node 22 LTS, `npm ci` → `npm test` → `npm run dist:win`), bukan compile
manual:

- **Rilis**: push tag `vX.Y.Z` (mis. `v2.2.1`) — Actions mem-build lalu
  menerbitkan zip portable sebagai asset GitHub Release untuk tag itu
  (membuat release kalau belum ada, upload `--clobber`).
- **Build manual tanpa rilis**: jalankan workflow lewat
  `workflow_dispatch` di tab Actions — zip diupload sebagai workflow
  artifact.
- `bin/wireproxy.exe` (~10 MB, komponen VPN terbundel) dan `licenses/`
  memang ter-commit; `node_modules/`, `dist/`, `*.zip`, dan data/log
  lokal di-`.gitignore`.

## Batas jujur
- Belum ditandatangani (unsigned); SmartScreen mungkin memperingatkan:
  "More info" → "Run anyway".
- Negara keluar WARP = Cloudflare terdekat (dari Asia Tenggara biasanya
  Singapore, kadang Japan) — tidak bisa dipilih dan tidak dijamin.
- VPN bawaan butuh UDP keluar; aplikasi mencoba port
  2408/500/1701/4500/4443/8443 bergiliran, tapi kalau ISP/router/firewall
  memblokir UDP semuanya, leak guard akan memblokir akun sampai mode
  diganti/dicek. Izinkan MuseMulti/wireproxy di Windows Firewall, coba
  Daftar ulang VPN, dan cek log VPN sebelum menyerah ke mode Langsung.
- Registrasi WARP memakai antarmuka klien Cloudflare yang tidak resmi
  untuk pihak ketiga; suatu saat bisa berubah/ditolak.
- v2.1.0 sudah jalan di Windows Fide tapi VPN-nya gagal (`ERR_PROXY_CONNECTION_FAILED`, leak guard memblokir akun) — v2.2.1 adalah perbaikannya dan belum terkonfirmasi di Windows-nya. Otomasi DOM auto-approve, broadcast, dan hide-email juga belum terbukti di Windows asli.
- Login tetap di halaman resmi di dalam aplikasi; aplikasi tidak melihat
  atau menyimpan password.
