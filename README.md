# FINS — Finance Information System POSI

Sistem keuangan **Yayasan Pendidikan POSI** (Pusat Olimpiade Sains Indonesia): pengajuan dana, kas & bank, dan pencocokan mutasi rekening.
FINS berdiri terpisah dari [HRIS POSI](https://github.com/AlvinAlvito/hris), tetapi keduanya saling terhubung: **karyawan cukup memakai HRIS**, sedangkan tim finance bekerja di FINS.

Produksi: **https://fins.posi.my.id**

---

## Fitur (Tahap 0–2)

| Modul | Isi |
|---|---|
| **Pengajuan Dana** | Menggantikan Google Form "Daftar Form Pengajuan Dana". Karyawan mengisi pengajuan di HRIS dan atasan menyetujuinya di sana. Di FINS, pengajuan melewati verifikasi Finance → persetujuan Direktur (bila nominal di atas batas) → pencairan + bukti transfer → LPJ dengan nota → selesai. Pada setiap tahap Finance bisa meminta revisi atau menolak. Nomor dokumen otomatis `PD/YYYY/MM/NNNN`. |
| **Kas & Bank** | Rekening bank dan kas kecil dengan saldo awal dan saldo berjalan. Mendukung transaksi manual dan pindah dana antar-rekening. Pencairan dan pengembalian sisa dana tercatat otomatis. Transaksi **tidak pernah dihapus**: yang salah dibatalkan dengan alasan. |
| **Mutasi Bank** | Upload export **CSV / Excel internet banking Mandiri**. Judul kolom dikenali otomatis (Posting Date, Remark, Debit, Credit, Balance, maupun versi Bahasa Indonesia). Mutasi yang sama tidak tersimpan dua kali. Pencocokan otomatis: uang keluar ↔ pencairan, uang masuk ↔ tagihan. Sisanya ditinjau manual: dicocokkan, dicatat sebagai transaksi, atau diabaikan. |
| **Tagihan Masuk** | Impor daftar pembayaran yang ditunggu (mis. rekap pendaftaran kompetisi) dari Excel. Tagihan otomatis ditandai lunas ketika ada mutasi masuk yang cocok. |
| **Pengaturan** | Batas nominal persetujuan Direktur, batas waktu LPJ, kategori biaya / pemasukan, pengguna & peran, log aktivitas, dan status integrasi HRIS. |

### Peran pengguna

| Peran | Hak |
|---|---|
| Super Admin | Semua fitur, termasuk pengguna & pengaturan |
| Finance | Verifikasi, pencairan, tinjau LPJ, kas & bank, mutasi, tagihan, kategori |
| Direktur | Persetujuan pengajuan bernominal besar, melihat semua data |
| Viewer | Hanya melihat |

Keamanan akun:
- Pengguna baru dan password yang direset **wajib diganti** saat login pertama.
- Akun dikunci sementara 15 menit setelah 5 kali salah password.
- Sesi lama otomatis tidak berlaku setelah password diganti.

---

## Arsitektur

```
   Karyawan / Atasan                         Tim Finance / Direktur
          │                                           │
   ┌──────▼───────┐   API antar-server (HMAC)   ┌──────▼───────┐
   │  HRIS POSI   │ ──── pengajuan, LPJ ──────▶ │     FINS     │
   │ (pintu masuk │ ◀─── status, bukti tf ───── │  (keuangan)  │
   │  karyawan)   │                             └──────┬───────┘
   └──────────────┘                                    │ upload CSV/Excel mutasi
                                                  Bank Mandiri
```

- **Data terpisah:** database, folder berkas, dan aplikasi FINS berdiri sendiri, sehingga pembaruan HRIS tidak menyentuh data keuangan.
- **Integrasi aman:**
  - Setiap pesan antar-server ditandatangani **HMAC-SHA256** dengan kunci bersama `INTEGRASI_RAHASIA`, ditambah cap waktu (maks. 5 menit). Pesan palsu maupun pesan yang diputar ulang ditolak.
  - Pesan keluar dicatat di tabel `integrasi_outbox`, lalu **dikirim ulang otomatis** sampai berhasil. Bila salah satu sistem sedang mati, data akan menyusul.
  - Penerima memproses pesan secara idempoten: kunci unik pada pengajuan, dan nomor `versi` pada status.
- **Pembagian alur Pengajuan Dana:**
  - Persetujuan atasan ada di HRIS.
  - Setelah disetujui, dokumen keuangannya (verifikasi, pencairan, LPJ, transaksi) dikelola FINS.
  - Status, catatan, dan bukti transfer dikirim balik ke HRIS beserta notifikasi untuk karyawan.

Endpoint integrasi: `POST /api/integrasi`, khusus untuk HRIS. Jenis pesan:

| Dari HRIS | Ke HRIS |
|---|---|
| `pengajuan.kirim`, `pengajuan.lpj`, `pengajuan.batal`, `ping` | `pengajuan.status` |

---

## Teknologi

- **Next.js 15** (App Router) + **React 19** + **TypeScript**
- **MySQL / MariaDB** lewat `mysql2`, zona waktu WIB
- `iron-session` (sesi terenkripsi), `bcryptjs` (password), `xlsx` (CSV/Excel), `lucide-react` (ikon)
- Gaya tampilan sama dengan HRIS: mode terang/gelap dan responsif di HP

Semua aksi API melewati satu pintu: `POST /api/<aksi>` dengan isi JSON, dan jawaban berbentuk `{ ok, data | error }`.

---

## Menjalankan secara lokal

Kebutuhan: Node.js 20+ dan MySQL 8 / MariaDB 10.6+.

```bash
npm install
cp .env.example .env.local     # lalu isi nilainya (lihat tabel di bawah)
npm run migrate                # membuat / memperbarui struktur database
npm run superadmin -- superadmin "Super Admin" "PasswordSementara123"
npm run dev                    # http://localhost:3001
```

### Variabel lingkungan (`.env.local`)

| Nama | Keterangan |
|---|---|
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASS` | Koneksi database FINS |
| `SESSION_SECRET` | Kunci enkripsi sesi, minimal 32 karakter acak |
| `INTEGRASI_RAHASIA` | Kunci HMAC integrasi; **harus sama persis** dengan nilai di `.env.local` HRIS (min. 32 karakter) |
| `HRIS_URL` | Alamat HRIS untuk pesan status, mis. `http://127.0.0.1:3050` |
| `STORAGE_DIR` | Folder penyimpanan lampiran (di luar folder publik) |
| `COOKIE_TIDAK_AMAN` | `1` hanya untuk uji lokal lewat http; **jangan dipakai di produksi** |
| `INTEGRASI_MATI` | `1` untuk mematikan pengiriman ulang otomatis (mis. di server staging) |

Di sisi HRIS, `.env.local` perlu berisi `FINS_URL` (mis. `http://127.0.0.1:3060`) dan `INTEGRASI_RAHASIA` yang sama.

### Skrip

| Perintah | Fungsi |
|---|---|
| `npm run migrate` | Membuat tabel yang belum ada, menambah kolom baru, dan melebarkan ENUM/VARCHAR. **Tidak pernah menghapus** tabel, kolom, atau data. Aman dijalankan berulang. |
| `npm run superadmin -- <username> "<Nama>" <password>` | Membuat atau mereset akun superadmin (wajib ganti password saat login) |
| `npm run build` / `npm start` | Build & jalankan mode produksi |
| `npm run typecheck` | Pemeriksaan TypeScript |

---

## Struktur folder

```
db/schema.sql            Skema database (sumber kebenaran untuk migrate)
scripts/                 migrate.mjs, superadmin.mjs, env.mjs
src/app/(app)/           Halaman: beranda, pengajuan, kas, mutasi, tagihan, pengaturan
src/app/api/[aksi]/      Pintu API untuk aplikasi
src/app/api/integrasi/   Pintu pesan antar-server dari HRIS
src/server/aksi/         Logika: pengajuan, kas, mutasi, akun, beranda
src/lib/                 db, sesi & peran (aturan), integrasi (HMAC + outbox),
                         pembaca mutasi Mandiri, penyimpanan berkas, pengaturan
src/components/          Kerangka tampilan (Shell), komponen bersama
src/instrumentation.ts   Kerja latar: kirim ulang pesan integrasi tiap 30 detik
```

---

## Deploy (produksi)

Pola deploy sama dengan HRIS: setiap rilis dibuat di folder baru, lalu aplikasi dipindahkan ke rilis tersebut setelah lolos uji.

```
/www/wwwroot/fins.posi.my.id/
├── .env.local                 (chmod 600, tidak ada di git)
├── storage/                   (lampiran; tidak ada di git)
├── ecosystem.config.cjs       (pm2 "posi-fins" → 127.0.0.1:3060)
└── releases/<commit>/         (.env.local & storage = symlink ke atas)
```

Urutan langkahnya:
1. Ekstrak rilis.
2. Jalankan `npm ci --omit=dev`, lalu `npm run migrate`.
3. Uji staging di port lain.
4. Jalankan `pm2 delete posi-fins && pm2 start ecosystem.config.cjs`.
5. Cek kesehatan aplikasi, lalu `pm2 save`.

Catatan deploy:
- Konfigurasi Next memakai `next.config.mjs`, bukan `.ts`, karena TypeScript tidak dipasang di server.
- Sebelum `pm2 start`, jangan biarkan variabel `.env.local` ikut terekspor di shell (`unset`). Kalau terbawa, nilai lama akan menimpa `.env.local`.
- Nginx memakai blok khusus di `extension/fins.posi.my.id/` agar tidak tertimpa pengaturan panel. HTTP otomatis dialihkan ke HTTPS begitu sertifikat terpasang.

---

## Rencana tahap berikutnya

| Tahap | Isi |
|---|---|
| 3 | Akuntansi inti: daftar akun (COA) yayasan, jurnal otomatis, buku besar, tutup buku, laporan keuangan (ISAK 35). Berjalan berdampingan dengan Accurate. |
| 4 | Anggaran & RAB event (menyatukan finance-rab.posi.my.id); realisasi otomatis dari Pengajuan Dana |
| 5 | Payroll dipindah dari HRIS; slip gaji tetap tampil di HRIS |
| 6 | Piutang/utang, aset tetap & penyusutan, pajak, tarik mutasi otomatis lewat API Mandiri |

---

© Yayasan Pendidikan POSI. Aplikasi internal; tidak untuk didistribusikan.
