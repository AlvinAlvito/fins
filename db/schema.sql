-- =====================================================================
-- FINS — Finance Information System Yayasan Pendidikan POSI
-- Dijalankan oleh scripts/migrate.mjs: membuat tabel yang belum ada, menambah kolom baru,
-- melebarkan ENUM/VARCHAR. Tidak pernah menghapus tabel, kolom, atau data.
-- Prinsip data keuangan: transaksi tidak dihapus permanen (dibatalkan), semua perubahan dicatat di log_aktivitas.
-- =====================================================================

CREATE TABLE IF NOT EXISTS users (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  username       VARCHAR(60)  NOT NULL,
  nama           VARCHAR(120) NOT NULL,
  email          VARCHAR(150) NOT NULL DEFAULT '',
  peran          ENUM('superadmin','finance','direktur','viewer') NOT NULL DEFAULT 'viewer',
  password_hash  VARCHAR(100) NOT NULL,
  wajib_ganti    TINYINT(1) NOT NULL DEFAULT 0,      -- wajib ganti password saat login berikutnya
  sesi_versi     INT NOT NULL DEFAULT 1,             -- naik saat password diganti -> semua sesi lama keluar
  aktif          TINYINT(1) NOT NULL DEFAULT 1,
  login_terakhir DATETIME NULL,
  gagal_login    INT NOT NULL DEFAULT 0,
  kunci_sampai   DATETIME NULL,                      -- dikunci sementara setelah salah password berulang
  created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS settings (
  k  VARCHAR(80) PRIMARY KEY,
  v  TEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO settings (k, v) VALUES
  ('nama_organisasi', 'Yayasan Pendidikan POSI'),
  ('batas_direktur', '0'),
  ('lpj_hari', '7');

CREATE TABLE IF NOT EXISTS log_aktivitas (
  id          BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id     INT NULL,
  user_nama   VARCHAR(120) NOT NULL DEFAULT '',
  aksi        VARCHAR(60)  NOT NULL,
  objek       VARCHAR(60)  NOT NULL DEFAULT '',
  objek_id    INT NULL,
  keterangan  VARCHAR(500) NOT NULL DEFAULT '',
  data_lama   TEXT,
  data_baru   TEXT,
  ip          VARCHAR(45)  NOT NULL DEFAULT '',
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (objek, objek_id), INDEX (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS kategori_biaya (
  id     INT AUTO_INCREMENT PRIMARY KEY,
  nama   VARCHAR(100) NOT NULL,
  arah   ENUM('keluar','masuk','keduanya') NOT NULL DEFAULT 'keluar',
  aktif  TINYINT(1) NOT NULL DEFAULT 1,
  urut   INT NOT NULL DEFAULT 0,
  UNIQUE KEY uq_kategori_nama (nama)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO kategori_biaya (nama, arah, urut) VALUES
  ('Operasional kantor', 'keluar', 1), ('ATK & perlengkapan', 'keluar', 2), ('Event & kompetisi', 'keluar', 3),
  ('Transportasi & perjalanan dinas', 'keluar', 4), ('Konsumsi', 'keluar', 5), ('Pemasaran & promosi', 'keluar', 6),
  ('IT, software & langganan', 'keluar', 7), ('Hadiah, sertifikat & medali', 'keluar', 8), ('Gaji & honor', 'keluar', 9),
  ('Pajak & administrasi bank', 'keluar', 10), ('Lain-lain', 'keduanya', 99),
  ('Pendaftaran kompetisi', 'masuk', 20), ('Sponsorship & kerja sama', 'masuk', 21), ('Pengembalian dana', 'masuk', 22);
INSERT IGNORE INTO kategori_biaya (nama, arah, urut) VALUES ('Refund peserta', 'keluar', 11), ('Cashback sekolah', 'keluar', 12);

-- rekening bank & kas
CREATE TABLE IF NOT EXISTS rekening (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  jenis           ENUM('bank','kas') NOT NULL DEFAULT 'bank',
  nama            VARCHAR(100) NOT NULL,              -- label, mis. "Mandiri Operasional"
  bank            VARCHAR(60)  NOT NULL DEFAULT '',
  nomor           VARCHAR(40)  NOT NULL DEFAULT '',
  atas_nama       VARCHAR(120) NOT NULL DEFAULT '',
  saldo_awal      DECIMAL(18,2) NOT NULL DEFAULT 0,
  tgl_saldo_awal  DATE NOT NULL,
  aktif           TINYINT(1) NOT NULL DEFAULT 1,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Pengajuan Dana: diisi karyawan di HRIS, disetujui atasan di HRIS, lalu diproses di sini
CREATE TABLE IF NOT EXISTS pengajuan_dana (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  hris_id          INT NULL,                          -- id di HRIS (kunci sinkronisasi)
  nomor            VARCHAR(30) NOT NULL,              -- PD/2026/12/0001
  pengaju_hris_id  INT NULL,
  pengaju_nama     VARCHAR(120) NOT NULL,
  pengaju_nik      VARCHAR(50)  NOT NULL DEFAULT '',
  pengaju_jabatan  VARCHAR(120) NOT NULL DEFAULT '',
  divisi           VARCHAR(120) NOT NULL DEFAULT '',
  nama_kebutuhan   VARCHAR(200) NOT NULL,
  keterangan       TEXT,
  kategori_id      INT NULL,
  rincian          TEXT,                              -- JSON [{item, qty, satuan, harga}]
  total            DECIMAL(18,2) NOT NULL DEFAULT 0,
  link_rincian     VARCHAR(500) NOT NULL DEFAULT '',
  bank_nama        VARCHAR(60)  NOT NULL DEFAULT '',
  bank_rekening    VARCHAR(40)  NOT NULL DEFAULT '',
  bank_atas_nama   VARCHAR(120) NOT NULL DEFAULT '',
  atasan_nama      VARCHAR(160) NOT NULL DEFAULT '',
  atasan_at        DATETIME NULL,
  atasan_catatan   VARCHAR(500) NOT NULL DEFAULT '',
  status           ENUM('verifikasi','revisi','direktur','pencairan','lpj','lpj_review','selesai','ditolak','batal') NOT NULL DEFAULT 'verifikasi',
  versi            INT NOT NULL DEFAULT 1,            -- naik setiap perubahan status (urutan sinkronisasi ke HRIS)
  perlu_direktur   TINYINT(1) NOT NULL DEFAULT 0,
  direktur_nama    VARCHAR(120) NOT NULL DEFAULT '',
  direktur_at      DATETIME NULL,
  verifikasi_nama  VARCHAR(120) NOT NULL DEFAULT '',
  verifikasi_at    DATETIME NULL,
  perlu_lpj        TINYINT(1) NOT NULL DEFAULT 1,
  rekening_id      INT NULL,                          -- rekening sumber pencairan
  cair_nominal     DECIMAL(18,2) NULL,
  cair_tanggal     DATE NULL,
  cair_nama        VARCHAR(120) NOT NULL DEFAULT '',
  lpj              TEXT,                              -- JSON {item:[{item, nominal}], total, catatan}
  lpj_total        DECIMAL(18,2) NULL,
  lpj_at           DATETIME NULL,
  selesai_at       DATETIME NULL,
  catatan_terakhir VARCHAR(1000) NOT NULL DEFAULT '',
  diterima_at      DATETIME NULL,                     -- pertama kali masuk FINS
  created_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pd_nomor (nomor),
  UNIQUE KEY uq_pd_hris (hris_id),
  INDEX (status), INDEX (divisi), INDEX (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS pengajuan_lampiran (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  pengajuan_id  INT NOT NULL,
  jenis         ENUM('bukti','nota','transfer') NOT NULL DEFAULT 'bukti',
  nama          VARCHAR(200) NOT NULL,
  path          VARCHAR(255) NOT NULL,
  mime          VARCHAR(100) NOT NULL DEFAULT '',
  ukuran        INT NOT NULL DEFAULT 0,
  sidik         CHAR(40) NOT NULL DEFAULT '',        -- sha1 isi berkas (lampiran yang sama tidak disimpan dua kali)
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (pengajuan_id, jenis),
  CONSTRAINT fk_lampiran_pd FOREIGN KEY (pengajuan_id) REFERENCES pengajuan_dana(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS pengajuan_riwayat (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  pengajuan_id  INT NOT NULL,
  aksi          VARCHAR(40)  NOT NULL,
  dari          VARCHAR(20)  NOT NULL DEFAULT '',
  ke            VARCHAR(20)  NOT NULL DEFAULT '',
  catatan       VARCHAR(1000) NOT NULL DEFAULT '',
  oleh_nama     VARCHAR(160) NOT NULL DEFAULT '',
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (pengajuan_id),
  CONSTRAINT fk_riwayat_pd FOREIGN KEY (pengajuan_id) REFERENCES pengajuan_dana(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- transaksi kas & bank (saldo rekening = saldo awal + transaksi aktif)
CREATE TABLE IF NOT EXISTS transaksi_kas (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  rekening_id   INT NOT NULL,
  tanggal       DATE NOT NULL,
  arah          ENUM('masuk','keluar') NOT NULL,
  nominal       DECIMAL(18,2) NOT NULL,
  keterangan    VARCHAR(500) NOT NULL DEFAULT '',
  kategori_id   INT NULL,
  sumber        ENUM('manual','pencairan','mutasi','lpj','klaim') NOT NULL DEFAULT 'manual',
  pengajuan_id  INT NULL,
  klaim_id      INT NULL,                             -- refund / cashback yang dibayar transaksi ini
  mutasi_id     INT NULL,                             -- mutasi bank yang menjadi bukti transaksi ini
  batal         TINYINT(1) NOT NULL DEFAULT 0,        -- tidak dihapus, dibatalkan
  batal_alasan  VARCHAR(300) NOT NULL DEFAULT '',
  dibuat_nama   VARCHAR(120) NOT NULL DEFAULT '',
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (rekening_id, tanggal), INDEX (pengajuan_id), INDEX (mutasi_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- mutasi rekening bank (upload CSV/Excel Mandiri; kelak juga dari API bank)
CREATE TABLE IF NOT EXISTS mutasi_batch (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  rekening_id  INT NOT NULL,
  nama_file    VARCHAR(200) NOT NULL DEFAULT '',
  sumber       ENUM('upload','api') NOT NULL DEFAULT 'upload',
  jumlah       INT NOT NULL DEFAULT 0,
  baru         INT NOT NULL DEFAULT 0,
  ganda        INT NOT NULL DEFAULT 0,
  tgl_awal     DATE NULL,
  tgl_akhir    DATE NULL,
  oleh_nama    VARCHAR(120) NOT NULL DEFAULT '',
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS mutasi_bank (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  rekening_id   INT NOT NULL,
  batch_id      INT NULL,
  waktu         DATETIME NOT NULL,
  tanggal       DATE NOT NULL,
  keterangan    VARCHAR(500) NOT NULL DEFAULT '',
  referensi     VARCHAR(120) NOT NULL DEFAULT '',
  debit         DECIMAL(18,2) NOT NULL DEFAULT 0,     -- uang keluar
  kredit        DECIMAL(18,2) NOT NULL DEFAULT 0,     -- uang masuk
  saldo         DECIMAL(18,2) NULL,
  sidik         CHAR(40) NOT NULL,                    -- penanda unik agar mutasi yang sama tidak masuk dua kali
  status        ENUM('baru','cocok','diabaikan') NOT NULL DEFAULT 'baru',
  cocok_jenis   ENUM('transaksi','tagihan') NULL,
  cocok_id      INT NULL,
  cocok_skor    TINYINT UNSIGNED NULL,
  cocok_oleh    VARCHAR(120) NOT NULL DEFAULT '',     -- 'otomatis' atau nama petugas
  catatan       VARCHAR(500) NOT NULL DEFAULT '',
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mutasi_sidik (sidik),
  INDEX (rekening_id, tanggal), INDEX (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- tagihan / pembayaran yang ditunggu (mis. pendaftaran kompetisi) untuk dicocokkan dengan mutasi masuk
CREATE TABLE IF NOT EXISTS tagihan (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  kelompok     VARCHAR(120) NOT NULL DEFAULT '',      -- mis. "JSO Sumut 2026"
  nama         VARCHAR(200) NOT NULL,
  keterangan   VARCHAR(500) NOT NULL DEFAULT '',
  nominal      DECIMAL(18,2) NOT NULL,
  tanggal      DATE NULL,                             -- tanggal bayar menurut data pendaftar (bila ada)
  status       ENUM('belum','lunas','batal') NOT NULL DEFAULT 'belum',
  mutasi_id    INT NULL,
  dibuat_nama  VARCHAR(120) NOT NULL DEFAULT '',
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (status, nominal), INDEX (kelompok)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- kotak keluar integrasi: pesan ke HRIS dikirim ulang sampai berhasil
CREATE TABLE IF NOT EXISTS integrasi_outbox (
  id            BIGINT AUTO_INCREMENT PRIMARY KEY,
  jenis         VARCHAR(40)  NOT NULL,
  kunci         VARCHAR(120) NOT NULL,                -- kunci unik pesan (idempoten)
  payload       MEDIUMTEXT NOT NULL,
  status        ENUM('antri','terkirim','gagal') NOT NULL DEFAULT 'antri',
  percobaan     INT NOT NULL DEFAULT 0,
  galat         VARCHAR(500) NOT NULL DEFAULT '',
  kirim_berikut DATETIME NULL,
  terkirim_at   DATETIME NULL,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_outbox_kunci (kunci),
  INDEX (status, kirim_berikut)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- =====================================================================
-- Pengajuan Refund & Cashback (dari HRIS; konsep sama dengan Pengajuan Dana)
-- alur: verifikasi Finance → [Direktur bila di atas batas] → transfer / serah tunai + bukti wajib → selesai
-- =====================================================================
-- Data kompetisi (dikelola Finance di menu Data Kompetisi); dipakai sebagai pilihan kompetisi di form Refund & Cashback HRIS.
-- Pengajuan menyimpan NAMA kompetisi (teks), jadi mengubah / menghapus data di sini tidak mengubah pengajuan lama.
CREATE TABLE IF NOT EXISTS kompetisi (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  nama        VARCHAR(160) NOT NULL,
  jenis       ENUM('online','offline') NOT NULL DEFAULT 'offline',
  tanggal     DATE NOT NULL,                         -- tanggal pelaksanaan
  dibuat_nama VARCHAR(120) NOT NULL DEFAULT '',
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_kompetisi_nama (nama), INDEX (tanggal)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS klaim (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  jenis            ENUM('refund','cashback') NOT NULL,
  nomor            VARCHAR(30) NOT NULL,                 -- RF/2026/12/0001 · CB/2026/12/0001
  hris_id          INT NOT NULL,
  pengaju_hris_id  INT NULL,
  pengaju_nama     VARCHAR(120) NOT NULL DEFAULT '',
  pengaju_nik      VARCHAR(50)  NOT NULL DEFAULT '',
  pengaju_jabatan  VARCHAR(120) NOT NULL DEFAULT '',
  divisi           VARCHAR(120) NOT NULL DEFAULT '',
  penerima_nama    VARCHAR(160) NOT NULL DEFAULT '',
  penerima_hp      VARCHAR(30)  NOT NULL DEFAULT '',
  kompetisi        VARCHAR(160) NOT NULL DEFAULT '',
  alasan           TEXT,
  sekolah          VARCHAR(200) NOT NULL DEFAULT '',
  provinsi         VARCHAR(80)  NOT NULL DEFAULT '',
  kota             VARCHAR(120) NOT NULL DEFAULT '',
  jumlah_peserta   INT NULL,
  potongan         DECIMAL(18,2) NULL,
  metode           ENUM('transfer','tunai') NOT NULL DEFAULT 'transfer',
  nominal          DECIMAL(18,2) NOT NULL DEFAULT 0,
  bank_nama        VARCHAR(60)  NOT NULL DEFAULT '',
  bank_rekening    VARCHAR(40)  NOT NULL DEFAULT '',
  bank_atas_nama   VARCHAR(160) NOT NULL DEFAULT '',
  status           ENUM('verifikasi','revisi','direktur','pencairan','selesai','ditolak','batal') NOT NULL DEFAULT 'verifikasi',
  versi            INT NOT NULL DEFAULT 1,
  catatan_terakhir VARCHAR(1000) NOT NULL DEFAULT '',
  perlu_direktur   TINYINT(1) NOT NULL DEFAULT 0,
  kategori_id      INT NULL,
  verifikasi_nama  VARCHAR(120) NOT NULL DEFAULT '',
  verifikasi_at    DATETIME NULL,
  direktur_nama    VARCHAR(120) NOT NULL DEFAULT '',
  direktur_at      DATETIME NULL,
  rekening_id      INT NULL,
  cair_nominal     DECIMAL(18,2) NULL,
  cair_tanggal     DATE NULL,
  cair_nama        VARCHAR(120) NOT NULL DEFAULT '',
  selesai_at       DATETIME NULL,
  diterima_at      DATETIME NULL,
  created_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_klaim_hris (hris_id), UNIQUE KEY uq_klaim_nomor (nomor),
  INDEX (jenis, status), INDEX (jenis, diterima_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS klaim_lampiran (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  klaim_id   INT NOT NULL,
  jenis      ENUM('acc','bukti','transfer') NOT NULL DEFAULT 'bukti',
  nama       VARCHAR(200) NOT NULL,
  path       VARCHAR(255) NOT NULL,
  mime       VARCHAR(100) NOT NULL DEFAULT '',
  ukuran     INT NOT NULL DEFAULT 0,
  sidik      CHAR(40) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (klaim_id, jenis),
  CONSTRAINT fk_klaim_lampiran FOREIGN KEY (klaim_id) REFERENCES klaim(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS klaim_riwayat (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  klaim_id   INT NOT NULL,
  aksi       VARCHAR(40) NOT NULL,
  dari       VARCHAR(20) NOT NULL DEFAULT '',
  ke         VARCHAR(20) NOT NULL DEFAULT '',
  catatan    VARCHAR(1000) NOT NULL DEFAULT '',
  oleh_nama  VARCHAR(160) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (klaim_id),
  CONSTRAINT fk_klaim_riwayat FOREIGN KEY (klaim_id) REFERENCES klaim(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- =====================================================================
-- AI Asisten (percakapan tersimpan, Super Admin dapat memantau semua)
-- =====================================================================
CREATE TABLE IF NOT EXISTS ai_percakapan (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  user_id      INT NOT NULL,
  judul        VARCHAR(150) NOT NULL DEFAULT '',
  jumlah_pesan INT NOT NULL DEFAULT 0,
  created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX (user_id, updated_at), INDEX (updated_at),
  CONSTRAINT fk_ai_percakapan_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_pesan (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  percakapan_id INT NOT NULL,
  role          ENUM('user','assistant') NOT NULL,
  isi           MEDIUMTEXT NOT NULL,
  jejak         TEXT,
  galat         TINYINT(1) NOT NULL DEFAULT 0,
  ai            VARCHAR(20) NOT NULL DEFAULT '',
  model         VARCHAR(60) NOT NULL DEFAULT '',
  token_masuk   INT NULL,
  token_keluar  INT NULL,
  durasi_ms     INT NULL,
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (percakapan_id, id),
  CONSTRAINT fk_ai_pesan_percakapan FOREIGN KEY (percakapan_id) REFERENCES ai_percakapan(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
