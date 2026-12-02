/* Alat (tools) AI Asisten FINS — semuanya hanya MEMBACA data keuangan. Konsep sama dengan AI Asisten HRIS:
   alat khusus untuk pertanyaan umum, query_sql (dengan pemeriksa sqlAman + transaksi READ ONLY) untuk sisanya. */
import { kueriBacaSaja, nilai, q, q1, type Baris } from '../db';
import { setgAngka } from '../pengaturan';
import { POLA_TGL, tglWIB } from '../waktu';
import { KOLOM_TERLARANG, periksaSql, TABEL_AI } from './sqlAman';

const uang = (n: unknown) => Math.round(Number(n ?? 0));
const awalBulan = () => tglWIB().slice(0, 8) + '01';
function rentang(a: unknown, z: unknown): [string, string] {
  const dari = POLA_TGL.test(String(a ?? '')) ? String(a) : awalBulan();
  let sampai = POLA_TGL.test(String(z ?? '')) ? String(z) : tglWIB();
  if (sampai < dari) sampai = dari;
  return [dari, sampai];
}
const LABEL_PD: Record<string, string> = { verifikasi: 'Menunggu verifikasi', revisi: 'Perlu revisi pengaju', direktur: 'Menunggu persetujuan Direktur', pencairan: 'Siap dicairkan',
  lpj: 'Menunggu LPJ', lpj_review: 'LPJ perlu ditinjau', selesai: 'Selesai', ditolak: 'Ditolak', batal: 'Dibatalkan pengaju' };
const LABEL_KL: Record<string, string> = { verifikasi: 'Menunggu verifikasi', revisi: 'Perlu revisi pengaju', direktur: 'Menunggu persetujuan Direktur', pencairan: 'Siap transfer',
  selesai: 'Selesai', ditolak: 'Ditolak', batal: 'Dibatalkan pengaju' };
const JENIS = { type: 'string', enum: ['dana', 'refund', 'cashback', 'semua'], description: 'dana = Pengajuan Dana, refund, cashback, atau semua' };

/* definisi alat untuk model (format OpenAI / Groq; dikonversi untuk Claude) */
export const DEFINISI_ALAT = [
  { type: 'function', function: { name: 'ringkasan_keuangan', description: 'Ringkasan keuangan: saldo setiap rekening/kas saat ini, total uang masuk & keluar pada periode, jumlah & nominal Pengajuan Dana / Refund / Cashback per status, mutasi bank yang belum dicocokkan, tagihan belum lunas, dan LPJ terlambat. Panggil ini untuk pertanyaan umum ("bagaimana kondisi keuangan", "berapa saldo", "apa yang perlu diproses").',
    parameters: { type: 'object', properties: { dari: { type: 'string', description: 'YYYY-MM-DD, bawaan awal bulan ini' }, sampai: { type: 'string', description: 'YYYY-MM-DD, bawaan hari ini' } } } } },
  { type: 'function', function: { name: 'cari_pengajuan', description: 'Daftar Pengajuan Dana / Refund / Cashback dengan saringan (kata kunci nomor/nama pengaju/penerima/kebutuhan/sekolah/kompetisi, status, divisi, kompetisi, rentang tanggal masuk). Maks 60 baris, terbaru dulu.',
    parameters: { type: 'object', properties: { jenis: JENIS, kata: { type: 'string' }, status: { type: 'string', description: 'verifikasi, revisi, direktur, pencairan, lpj, lpj_review, selesai, ditolak, batal, atau "aktif" (belum selesai)' },
      divisi: { type: 'string' }, kompetisi: { type: 'string' }, dari: { type: 'string' }, sampai: { type: 'string' }, batas: { type: 'number' } } } } },
  { type: 'function', function: { name: 'detail_pengajuan', description: 'Detail satu pengajuan (rincian, riwayat proses, pencairan, LPJ) berdasarkan nomor, mis. PD/2026/12/0001, RF/2026/12/0003, CB/2026/12/0010.',
    parameters: { type: 'object', properties: { nomor: { type: 'string' } }, required: ['nomor'] } } },
  { type: 'function', function: { name: 'rekap_pengajuan', description: 'Rekap jumlah & total nominal pengajuan dikelompokkan per divisi / kategori / kompetisi / bulan / pengaju / status / sekolah, pada rentang tanggal masuk. Untuk peringkat & perbandingan.',
    parameters: { type: 'object', properties: { jenis: JENIS, kelompok: { type: 'string', enum: ['divisi', 'kategori', 'kompetisi', 'bulan', 'pengaju', 'status', 'sekolah'] },
      hanya_selesai: { type: 'boolean', description: 'true = hanya yang sudah dicairkan / selesai' }, dari: { type: 'string' }, sampai: { type: 'string' } }, required: ['kelompok'] } } },
  { type: 'function', function: { name: 'transaksi_kas', description: 'Transaksi kas & bank (masuk/keluar) pada rentang tanggal, bisa disaring rekening, arah, kategori, kata kunci; berikut total masuk/keluar & per kategori.',
    parameters: { type: 'object', properties: { dari: { type: 'string' }, sampai: { type: 'string' }, rekening: { type: 'string' }, arah: { type: 'string', enum: ['masuk', 'keluar'] },
      kategori: { type: 'string' }, kata: { type: 'string' }, batas: { type: 'number' } } } } },
  { type: 'function', function: { name: 'mutasi_bank', description: 'Mutasi rekening bank hasil upload (status baru = belum dicocokkan, cocok, diabaikan) pada rentang tanggal, dengan total debit/kredit.',
    parameters: { type: 'object', properties: { status: { type: 'string', enum: ['baru', 'cocok', 'diabaikan'] }, dari: { type: 'string' }, sampai: { type: 'string' }, kata: { type: 'string' }, batas: { type: 'number' } } } } },
  { type: 'function', function: { name: 'tagihan_masuk', description: 'Tagihan / pembayaran yang ditunggu (mis. pendaftaran kompetisi): status belum/lunas/batal, per kelompok, dengan total.',
    parameters: { type: 'object', properties: { status: { type: 'string', enum: ['belum', 'lunas', 'batal'] }, kelompok: { type: 'string' }, kata: { type: 'string' }, batas: { type: 'number' } } } } },
  { type: 'function', function: { name: 'lihat_skema', description: 'Daftar tabel & kolom yang boleh dibaca. Panggil sekali sebelum menulis query_sql.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'query_sql', description: 'Jalankan SATU kueri SELECT baca-saja (MySQL/MariaDB) untuk pertanyaan yang tidak tercakup alat lain. Sebutkan kolom eksplisit (tanpa SELECT *), maksimal 200 baris. Hanya tabel di skema yang diberikan.',
    parameters: { type: 'object', properties: { sql: { type: 'string' }, tujuan: { type: 'string', description: 'tujuan kueri dalam bahasa sehari-hari' } }, required: ['sql', 'tujuan'] } } },
];

/* ---------- ringkasan ---------- */
async function ringkasanKeuangan(a: Baris) {
  const [dari, sampai] = rentang(a.dari, a.sampai);
  const rek = await q(`SELECT r.nama, r.jenis, r.bank, r.saldo_awal + COALESCE((SELECT SUM(IF(t.arah='masuk',t.nominal,-t.nominal)) FROM transaksi_kas t WHERE t.rekening_id=r.id AND t.batal=0 AND t.tanggal>=r.tgl_saldo_awal),0) saldo
    FROM rekening r WHERE r.aktif=1 ORDER BY r.jenis, r.nama`);
  const arus = await q1(`SELECT COALESCE(SUM(IF(arah='masuk',nominal,0)),0) masuk, COALESCE(SUM(IF(arah='keluar',nominal,0)),0) keluar FROM transaksi_kas WHERE batal=0 AND tanggal BETWEEN ? AND ?`, [dari, sampai]);
  const pd = await q('SELECT status, COUNT(*) n, SUM(total) t FROM pengajuan_dana GROUP BY status');
  const kl = await q('SELECT jenis, status, COUNT(*) n, SUM(nominal) t FROM klaim GROUP BY jenis, status');
  const mutasi = await q1("SELECT COUNT(*) n, COALESCE(SUM(debit),0) d, COALESCE(SUM(kredit),0) k FROM mutasi_bank WHERE status='baru'");
  const tagihan = await q1("SELECT COUNT(*) n, COALESCE(SUM(nominal),0) t FROM tagihan WHERE status='belum'");
  const lpjHari = await setgAngka('lpj_hari', 7);
  const lpjTelat = await nilai<number>("SELECT COUNT(*) FROM pengajuan_dana WHERE status='lpj' AND cair_tanggal < DATE_SUB(CURDATE(), INTERVAL ? DAY)", [lpjHari]);
  const grup = (rows: Baris[], label: Record<string, string>) => rows.map((x) => ({ status: label[x.status] ?? x.status, jumlah: Number(x.n), nominal: uang(x.t) }));
  return {
    periode_arus_kas: `${dari} s.d. ${sampai}`, saldo_rekening: rek.map((r) => ({ rekening: r.nama, jenis: r.jenis, bank: r.bank, saldo: uang(r.saldo) })),
    total_saldo: uang(rek.reduce((s, r) => s + Number(r.saldo), 0)), uang_masuk: uang(arus?.masuk), uang_keluar: uang(arus?.keluar),
    pengajuan_dana: grup(pd, LABEL_PD), refund: grup(kl.filter((x) => x.jenis === 'refund'), LABEL_KL), cashback: grup(kl.filter((x) => x.jenis === 'cashback'), LABEL_KL),
    mutasi_belum_dicocokkan: { jumlah: Number(mutasi?.n ?? 0), uang_keluar: uang(mutasi?.d), uang_masuk: uang(mutasi?.k) },
    tagihan_belum_lunas: { jumlah: Number(tagihan?.n ?? 0), nominal: uang(tagihan?.t) }, lpj_terlambat: Number(lpjTelat ?? 0), batas_lpj_hari: lpjHari,
  };
}

/* ---------- pengajuan (dana / refund / cashback) ---------- */
function sqlPengajuan(jenis: string) {
  // satu bentuk kolom untuk ketiga jenis
  const dana = `SELECT 'dana' jenis, p.id, p.nomor, p.pengaju_nama pengaju, p.divisi, p.nama_kebutuhan judul, '' penerima, '' kompetisi, '' sekolah, p.total nominal, p.status,
    k.nama kategori, p.diterima_at, p.cair_nominal, p.cair_tanggal FROM pengajuan_dana p LEFT JOIN kategori_biaya k ON k.id=p.kategori_id`;
  const klaim = (j: string) => `SELECT p.jenis, p.id, p.nomor, p.pengaju_nama pengaju, p.divisi, CONCAT(IF(p.jenis='refund','Refund ','Cashback '), p.penerima_nama) judul, p.penerima_nama penerima,
    p.kompetisi, p.sekolah, p.nominal, p.status, k.nama kategori, p.diterima_at, p.cair_nominal, p.cair_tanggal FROM klaim p LEFT JOIN kategori_biaya k ON k.id=p.kategori_id WHERE p.jenis='${j}'`;
  if (jenis === 'dana') return dana;
  if (jenis === 'refund' || jenis === 'cashback') return klaim(jenis);
  return `${dana} UNION ALL ${klaim('refund')} UNION ALL ${klaim('cashback')}`;
}
async function cariPengajuan(a: Baris) {
  const jenis = ['dana', 'refund', 'cashback'].includes(String(a.jenis)) ? String(a.jenis) : 'semua';
  const w: string[] = [], p: unknown[] = [];
  if (a.status === 'aktif') w.push("x.status NOT IN ('selesai','ditolak','batal')");
  else if (a.status) { w.push('x.status=?'); p.push(String(a.status)); }
  if (a.divisi) { w.push('x.divisi LIKE ?'); p.push('%' + a.divisi + '%'); }
  if (a.kompetisi) { w.push('x.kompetisi LIKE ?'); p.push('%' + a.kompetisi + '%'); }
  if (POLA_TGL.test(String(a.dari ?? ''))) { w.push('x.diterima_at >= ?'); p.push(a.dari); }
  if (POLA_TGL.test(String(a.sampai ?? ''))) { w.push('x.diterima_at < DATE_ADD(?, INTERVAL 1 DAY)'); p.push(a.sampai); }
  if (a.kata) { const k = '%' + String(a.kata) + '%'; w.push('(x.nomor LIKE ? OR x.pengaju LIKE ? OR x.judul LIKE ? OR x.penerima LIKE ? OR x.sekolah LIKE ? OR x.kompetisi LIKE ?)'); p.push(k, k, k, k, k, k); }
  const batas = Math.max(1, Math.min(60, Number(a.batas) || 30));
  const rows = await q(`SELECT * FROM (${sqlPengajuan(jenis)}) x ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY x.diterima_at DESC LIMIT ${batas}`, p);
  const total = await q1(`SELECT COUNT(*) n, COALESCE(SUM(x.nominal),0) t FROM (${sqlPengajuan(jenis)}) x ${w.length ? 'WHERE ' + w.join(' AND ') : ''}`, p);
  return { jenis, jumlah_cocok: Number(total?.n ?? 0), total_nominal: uang(total?.t), ditampilkan: rows.length,
    pengajuan: rows.map((r) => ({ jenis: r.jenis, nomor: r.nomor, judul: r.judul, pengaju: r.pengaju, divisi: r.divisi, kompetisi: r.kompetisi || undefined, sekolah: r.sekolah || undefined,
      nominal: uang(r.nominal), status: (r.jenis === 'dana' ? LABEL_PD : LABEL_KL)[r.status] ?? r.status, kategori: r.kategori || undefined, masuk: String(r.diterima_at ?? '').slice(0, 10),
      dicairkan: r.cair_nominal == null ? undefined : `${uang(r.cair_nominal)} pada ${r.cair_tanggal}` })) };
}
async function detailPengajuan(a: Baris) {
  const nomor = String(a.nomor ?? '').trim().toUpperCase();
  if (nomor.startsWith('PD/')) {
    const p = await q1('SELECT p.*, k.nama kategori FROM pengajuan_dana p LEFT JOIN kategori_biaya k ON k.id=p.kategori_id WHERE p.nomor=?', [nomor]);
    if (!p) throw new Error('Nomor pengajuan tidak ditemukan');
    const riw = await q('SELECT aksi, catatan, oleh_nama, created_at FROM pengajuan_riwayat WHERE pengajuan_id=? ORDER BY id', [p.id]);
    let rincian: unknown = []; try { rincian = JSON.parse(p.rincian || '[]'); } catch { /* */ }
    let lpj: unknown = null; try { lpj = p.lpj ? JSON.parse(p.lpj) : null; } catch { /* */ }
    return { jenis: 'Pengajuan Dana', nomor: p.nomor, kebutuhan: p.nama_kebutuhan, keterangan: p.keterangan, pengaju: p.pengaju_nama, jabatan: p.pengaju_jabatan, divisi: p.divisi,
      total: uang(p.total), status: LABEL_PD[p.status] ?? p.status, kategori: p.kategori, rincian, atasan: p.atasan_nama || undefined, verifikasi: p.verifikasi_nama || undefined,
      direktur: p.direktur_nama || undefined, dicairkan: p.cair_nominal == null ? null : { nominal: uang(p.cair_nominal), tanggal: p.cair_tanggal, oleh: p.cair_nama },
      lpj, lpj_total: p.lpj_total == null ? null : uang(p.lpj_total), catatan_terakhir: p.catatan_terakhir || undefined,
      riwayat: riw.map((r) => ({ aksi: r.aksi, catatan: r.catatan || undefined, oleh: r.oleh_nama, waktu: r.created_at })) };
  }
  const p = await q1('SELECT p.*, k.nama kategori FROM klaim p LEFT JOIN kategori_biaya k ON k.id=p.kategori_id WHERE p.nomor=?', [nomor]);
  if (!p) throw new Error('Nomor pengajuan tidak ditemukan');
  const riw = await q('SELECT aksi, catatan, oleh_nama, created_at FROM klaim_riwayat WHERE klaim_id=? ORDER BY id', [p.id]);
  return { jenis: p.jenis === 'refund' ? 'Refund' : 'Cashback', nomor: p.nomor, pengaju: p.pengaju_nama, divisi: p.divisi, penerima: p.penerima_nama, kompetisi: p.kompetisi,
    sekolah: p.sekolah || undefined, wilayah: [p.kota, p.provinsi].filter(Boolean).join(', ') || undefined, alasan_atau_keterangan: p.alasan || undefined,
    jumlah_peserta: p.jumlah_peserta ?? undefined, potongan_per_peserta: p.potongan == null ? undefined : uang(p.potongan), metode: p.metode, nominal: uang(p.nominal),
    status: LABEL_KL[p.status] ?? p.status, kategori: p.kategori, verifikasi: p.verifikasi_nama || undefined, direktur: p.direktur_nama || undefined,
    selesai: p.cair_nominal == null ? null : { nominal: uang(p.cair_nominal), tanggal: p.cair_tanggal, oleh: p.cair_nama }, catatan_terakhir: p.catatan_terakhir || undefined,
    riwayat: riw.map((r) => ({ aksi: r.aksi, catatan: r.catatan || undefined, oleh: r.oleh_nama, waktu: r.created_at })) };
}
async function rekapPengajuan(a: Baris) {
  const jenis = ['dana', 'refund', 'cashback'].includes(String(a.jenis)) ? String(a.jenis) : 'semua';
  const [dari, sampai] = rentang(a.dari ?? tglWIB().slice(0, 4) + '-01-01', a.sampai);
  const kolom: Record<string, string> = { divisi: "COALESCE(NULLIF(x.divisi,''),'(tanpa divisi)')", kategori: "COALESCE(x.kategori,'(belum dikategorikan)')",
    kompetisi: "COALESCE(NULLIF(x.kompetisi,''),'(tanpa kompetisi)')", bulan: "DATE_FORMAT(x.diterima_at,'%Y-%m')", pengaju: 'x.pengaju', status: 'x.status',
    sekolah: "COALESCE(NULLIF(x.sekolah,''),'(tanpa sekolah)')" };
  const kel = kolom[String(a.kelompok)] ?? kolom.divisi;
  const rows = await q(`SELECT ${kel} k, COUNT(*) n, SUM(x.nominal) t, SUM(COALESCE(x.cair_nominal,0)) c FROM (${sqlPengajuan(jenis)}) x
    WHERE x.diterima_at >= ? AND x.diterima_at < DATE_ADD(?, INTERVAL 1 DAY) ${a.hanya_selesai ? "AND x.cair_nominal IS NOT NULL" : "AND x.status NOT IN ('batal')"}
    GROUP BY k ORDER BY t DESC LIMIT 60`, [dari, sampai]);
  return { jenis, kelompok: a.kelompok, rentang: `${dari} s.d. ${sampai}`, catatan: a.hanya_selesai ? 'Hanya yang sudah dicairkan/selesai.' : 'Tidak termasuk yang dibatalkan.',
    baris: rows.map((r) => ({ [String(a.kelompok)]: String(a.kelompok) === 'status' ? (LABEL_PD[r.k] ?? LABEL_KL[r.k] ?? r.k) : r.k, jumlah: Number(r.n), total_diajukan: uang(r.t), total_dicairkan: uang(r.c) })) };
}

/* ---------- kas, mutasi, tagihan ---------- */
async function transaksiKas(a: Baris) {
  const [dari, sampai] = rentang(a.dari, a.sampai);
  const w = ['t.batal=0', 't.tanggal BETWEEN ? AND ?'], p: unknown[] = [dari, sampai];
  if (a.rekening) { w.push('r.nama LIKE ?'); p.push('%' + a.rekening + '%'); }
  if (a.arah === 'masuk' || a.arah === 'keluar') { w.push('t.arah=?'); p.push(a.arah); }
  if (a.kategori) { w.push('k.nama LIKE ?'); p.push('%' + a.kategori + '%'); }
  if (a.kata) { w.push('t.keterangan LIKE ?'); p.push('%' + a.kata + '%'); }
  const dasar = `FROM transaksi_kas t JOIN rekening r ON r.id=t.rekening_id LEFT JOIN kategori_biaya k ON k.id=t.kategori_id WHERE ${w.join(' AND ')}`;
  const tot = await q1(`SELECT COUNT(*) n, COALESCE(SUM(IF(t.arah='masuk',t.nominal,0)),0) m, COALESCE(SUM(IF(t.arah='keluar',t.nominal,0)),0) kl ${dasar}`, p);
  const perKat = await q(`SELECT COALESCE(k.nama,'(tanpa kategori)') k, t.arah, SUM(t.nominal) s, COUNT(*) n ${dasar} GROUP BY k, t.arah ORDER BY s DESC LIMIT 30`, p);
  const rows = await q(`SELECT t.tanggal, r.nama rekening, t.arah, t.nominal, t.keterangan, k.nama kategori, t.sumber, t.mutasi_id ${dasar} ORDER BY t.tanggal DESC, t.id DESC LIMIT ${Math.max(1, Math.min(80, Number(a.batas) || 40))}`, p);
  return { rentang: `${dari} s.d. ${sampai}`, jumlah_transaksi: Number(tot?.n ?? 0), total_masuk: uang(tot?.m), total_keluar: uang(tot?.kl),
    per_kategori: perKat.map((x) => ({ kategori: x.k, arah: x.arah, total: uang(x.s), jumlah: Number(x.n) })),
    transaksi: rows.map((x) => ({ tanggal: x.tanggal, rekening: x.rekening, arah: x.arah, nominal: uang(x.nominal), keterangan: x.keterangan, kategori: x.kategori || undefined,
      sumber: x.sumber, cocok_mutasi_bank: !!x.mutasi_id })) };
}
async function mutasiBank(a: Baris) {
  const [dari, sampai] = rentang(a.dari ?? '2000-01-01', a.sampai);
  const w = ['m.tanggal BETWEEN ? AND ?'], p: unknown[] = [dari, sampai];
  if (a.status) { w.push('m.status=?'); p.push(a.status); }
  if (a.kata) { w.push('m.keterangan LIKE ?'); p.push('%' + a.kata + '%'); }
  const dasar = `FROM mutasi_bank m JOIN rekening r ON r.id=m.rekening_id WHERE ${w.join(' AND ')}`;
  const tot = await q1(`SELECT COUNT(*) n, COALESCE(SUM(m.debit),0) d, COALESCE(SUM(m.kredit),0) k ${dasar}`, p);
  const rows = await q(`SELECT m.tanggal, r.nama rekening, m.keterangan, m.debit, m.kredit, m.status, m.cocok_jenis ${dasar} ORDER BY m.tanggal DESC, m.id DESC LIMIT ${Math.max(1, Math.min(80, Number(a.batas) || 40))}`, p);
  return { rentang: `${dari} s.d. ${sampai}`, jumlah: Number(tot?.n ?? 0), total_uang_keluar: uang(tot?.d), total_uang_masuk: uang(tot?.k),
    mutasi: rows.map((x) => ({ tanggal: x.tanggal, rekening: x.rekening, keterangan: x.keterangan, keluar: uang(x.debit), masuk: uang(x.kredit), status: x.status, dicocokkan_dengan: x.cocok_jenis || undefined })) };
}
async function tagihanMasuk(a: Baris) {
  const w: string[] = [], p: unknown[] = [];
  if (a.status) { w.push('status=?'); p.push(a.status); }
  if (a.kelompok) { w.push('kelompok LIKE ?'); p.push('%' + a.kelompok + '%'); }
  if (a.kata) { w.push('(nama LIKE ? OR keterangan LIKE ?)'); p.push('%' + a.kata + '%', '%' + a.kata + '%'); }
  const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
  const per = await q(`SELECT kelompok, status, COUNT(*) n, SUM(nominal) t FROM tagihan ${where} GROUP BY kelompok, status ORDER BY kelompok LIMIT 60`, p);
  const rows = await q(`SELECT kelompok, nama, nominal, status, tanggal FROM tagihan ${where} ORDER BY id DESC LIMIT ${Math.max(1, Math.min(80, Number(a.batas) || 40))}`, p);
  return { per_kelompok: per.map((x) => ({ kelompok: x.kelompok || '(tanpa kelompok)', status: x.status, jumlah: Number(x.n), total: uang(x.t) })),
    tagihan: rows.map((x) => ({ kelompok: x.kelompok, nama: x.nama, nominal: uang(x.nominal), status: x.status, tanggal: x.tanggal })) };
}

async function querySql(a: Baris) {
  const sql = periksaSql(String(a.sql ?? ''));
  const rows = await kueriBacaSaja(sql, 200, 5000);
  return { jumlah_baris: rows.length, dibatasi_200: rows.length >= 200, baris: rows };
}

export async function jalankanAlat(nama: string, argumen: Baris): Promise<unknown> {
  switch (nama) {
    case 'ringkasan_keuangan': return ringkasanKeuangan(argumen);
    case 'cari_pengajuan': return cariPengajuan(argumen);
    case 'detail_pengajuan': return detailPengajuan(argumen);
    case 'rekap_pengajuan': return rekapPengajuan(argumen);
    case 'transaksi_kas': return transaksiKas(argumen);
    case 'mutasi_bank': return mutasiBank(argumen);
    case 'tagihan_masuk': return tagihanMasuk(argumen);
    case 'query_sql': return querySql(argumen);
    case 'lihat_skema': return { skema: await ringkasSkema() };
    default: throw new Error('Alat tidak dikenal: ' + nama);
  }
}

export async function ringkasSkema(): Promise<string> {
  const rows = await q(`SELECT table_name t, column_name c, column_type ty FROM information_schema.columns
    WHERE table_schema=DATABASE() AND table_name IN (${TABEL_AI.map(() => '?').join(',')}) ORDER BY table_name, ordinal_position`, TABEL_AI);
  const peta = new Map<string, string[]>();
  for (const r of rows) {
    if (KOLOM_TERLARANG.includes(String(r.c).toLowerCase())) continue;
    if (!peta.has(r.t)) peta.set(r.t, []);
    peta.get(r.t)!.push(`${r.c} ${String(r.ty).replace(/^(varchar|int|decimal|tinyint|bigint)\(.*\)$/, '$1').slice(0, 60)}`);
  }
  return [...peta.entries()].map(([t, k]) => `${t}(${k.join(', ')})`).join('\n');
}

export async function konteksAturan(): Promise<string> {
  const batas = await setgAngka('batas_direktur', 0), lpj = await setgAngka('lpj_hari', 7);
  return `Kebijakan FINS: pengajuan bernominal di atas ${batas > 0 ? 'Rp' + batas.toLocaleString('id-ID') : '(tidak ada batas)'} perlu persetujuan Direktur; LPJ Pengajuan Dana wajib dalam ${lpj} hari setelah pencairan.`;
}
