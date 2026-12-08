/* Analisis & laporan pengajuan: Pengajuan Dana, Refund, Cashback, atau ketiganya sekaligus ("semua", di Beranda).
   lap_pengajuan → angka ringkasan, tren, sebaran status, rincian per kelompok (+ daftar bila diminta, untuk PDF)
   lap_excel     → .xlsx berwarna (lib/excelLaporan.ts): sheet utama format pembukuan Finance
                   (TANGGAL · KATEGORI · PERIHAL · JUMLAH · PIC · STATUS · NO REK) + Ringkasan, Tren, Rincian, dan rincian per jenis.
   Periode memakai tanggal pengajuan masuk ke FINS (diterima_at). Ketiga tabel dibaca lewat satu UNION agar rumusnya sama. */
import { q, q1, type Baris } from '@/lib/db';
import { gagal, s } from '@/lib/http';
import { logAksi, need } from '@/lib/aturan';
import { POLA_TGL, sekarangSql } from '@/lib/waktu';
import { bukuLaporan } from '@/lib/excelLaporan';
import { LABEL_STATUS } from './pengajuan';
import { LABEL_KLAIM } from './klaim';
import type { KumpulanAksi } from '../daftar';

export type JenisLap = 'dana' | 'refund' | 'cashback' | 'semua';
type JenisData = Exclude<JenisLap, 'semua'>;
export const NAMA_LAP: Record<JenisLap, string> = { dana: 'Pengajuan Dana', refund: 'Pengajuan Refund', cashback: 'Pengajuan Cashback', semua: 'Semua Pengajuan' };
const NAMA_JENIS: Record<JenisData, string> = { dana: 'Pengajuan Dana', refund: 'Refund', cashback: 'Cashback' };
/* status sebelum uang keluar = antrean; ditolak & batal = gugur */
const ANTREAN = "('verifikasi','revisi','direktur','pencairan')";
const GUGUR = "('ditolak','batal')";
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const BULAN_PANJANG = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const MAKS_DAFTAR = 5000;

const uang = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;
const angka = (n: unknown) => Number(n ?? 0) || 0;
const jenisSah = (m: Record<string, unknown>): JenisLap => {
  const j = s(m, 'jenis');
  return j === 'dana' || j === 'refund' || j === 'cashback' || j === 'semua' ? j : gagal('Jenis laporan tidak sah');
};
const tglTeks = (t: string) => { const [y, b, d] = t.split('-').map(Number); return `${d} ${BULAN_PANJANG[b - 1]} ${y}`; };
const geser = (t: string, hari: number) => { const d = new Date(t + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + hari); return d.toISOString().slice(0, 10); };
const selisihHari = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const tgl = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : '');
const rp = (n: number) => 'Rp ' + Math.round(n).toLocaleString('id-ID');

/* satu sumber untuk ketiga jenis pengajuan; kolom yang tidak dimiliki suatu jenis diisi kosong */
const UNION = `(
  SELECT 'dana' jenis_lap, d.id, d.nomor, d.diterima_at, d.created_at, d.total nominal, d.cair_nominal, d.cair_tanggal, d.selesai_at, d.status, d.divisi,
    d.pengaju_nama, d.pengaju_nik, '' kompetisi, kb.nama kategori, d.nama_kebutuhan, d.keterangan, '' penerima_nama, '' sekolah, '' provinsi, '' kota,
    NULL jumlah_peserta, NULL potongan, 'transfer' metode, '' alasan, d.bank_nama, d.bank_rekening, d.bank_atas_nama, d.cair_nama, d.verifikasi_nama,
    d.lpj_total, rk.nama rekening_sumber
  FROM pengajuan_dana d LEFT JOIN kategori_biaya kb ON kb.id=d.kategori_id LEFT JOIN rekening rk ON rk.id=d.rekening_id
  UNION ALL
  SELECT c.jenis, c.id, c.nomor, c.diterima_at, c.created_at, c.nominal, c.cair_nominal, c.cair_tanggal, c.selesai_at, c.status, c.divisi,
    c.pengaju_nama, c.pengaju_nik, c.kompetisi, kb.nama, '', c.alasan, c.penerima_nama, c.sekolah, c.provinsi, c.kota,
    c.jumlah_peserta, c.potongan, c.metode, c.alasan, c.bank_nama, c.bank_rekening, c.bank_atas_nama, c.cair_nama, c.verifikasi_nama,
    NULL, rk.nama
  FROM klaim c LEFT JOIN kategori_biaya kb ON kb.id=c.kategori_id LEFT JOIN rekening rk ON rk.id=c.rekening_id
) p`;
const labelStatus = (jenis: JenisLap): Record<string, string> => (jenis === 'dana' ? LABEL_STATUS : jenis === 'semua' ? { ...LABEL_KLAIM, ...LABEL_STATUS } : LABEL_KLAIM);
const labelBaris = (jenisData: string, status: string) => (jenisData === 'dana' ? LABEL_STATUS[status as keyof typeof LABEL_STATUS] : LABEL_KLAIM[status]) ?? status;

/* periode: dari & sampai (YYYY-MM-DD), keduanya kosong = semua data */
function bacaPeriode(m: Record<string, unknown>) {
  let dari = s(m, 'dari'), sampai = s(m, 'sampai');
  if (dari && !POLA_TGL.test(dari)) gagal('Tanggal awal tidak sah');
  if (sampai && !POLA_TGL.test(sampai)) gagal('Tanggal akhir tidak sah');
  if (dari && sampai && dari > sampai) [dari, sampai] = [sampai, dari];
  const label = dari && sampai ? (dari === sampai ? tglTeks(dari) : `${tglTeks(dari)} – ${tglTeks(sampai)}`)
    : dari ? `Sejak ${tglTeks(dari)}` : sampai ? `Sampai ${tglTeks(sampai)}` : 'Semua periode';
  return { dari, sampai, label };
}

export type Kelompok = { nama: string; n: number; nominal: number; ekstra?: number };
export type Rincian = { kunci: string; judul: string; satuan?: string; baris: Kelompok[] };

/* 8 teratas + "Lainnya" agar grafik tetap terbaca */
function lipat(l: Kelompok[], maks = 8): Kelompok[] {
  if (l.length <= maks) return l;
  const atas = l.slice(0, maks - 1), sisa = l.slice(maks - 1);
  return [...atas, { nama: `Lainnya (${sisa.length})`, n: sisa.reduce((a, x) => a + x.n, 0), nominal: uang(sisa.reduce((a, x) => a + x.nominal, 0)),
    ekstra: sisa.some((x) => x.ekstra != null) ? sisa.reduce((a, x) => a + (x.ekstra ?? 0), 0) : undefined }];
}

/* kolom sheet utama, mengikuti pembukuan Finance: KATEGORI "REFUND <kompetisi>", PERIHAL "<pengaju> <penerima> <kompetisi> : <alasan>" dst. */
const namaDepan = (t: unknown) => String(t ?? '').trim().split(/\s+/)[0] ?? '';
function baris(r: Baris) {
  const j = r.jenis_lap as JenisData, cair = r.cair_nominal != null;
  const kategori = j === 'dana' ? 'PENGAJUAN DANA' : `${j === 'refund' ? 'REFUND' : 'CASHBACK'}${r.kompetisi ? ' ' + String(r.kompetisi).toUpperCase() : ''}`;
  const perihal = j === 'dana'
    ? [r.pengaju_nama, r.nama_kebutuhan, r.keterangan && r.keterangan !== r.nama_kebutuhan ? r.keterangan : ''].filter(Boolean).join(' ')
    : j === 'refund'
      ? `${namaDepan(r.pengaju_nama)} ${r.penerima_nama}${r.kompetisi ? ' ' + r.kompetisi : ''}${r.alasan ? ' : ' + r.alasan : ''}`
      : `${namaDepan(r.pengaju_nama)} ${r.penerima_nama}${r.sekolah ? ' ' + r.sekolah : ''}`
        + (r.jumlah_peserta && r.potongan ? ` Potongan sebanyak ${r.jumlah_peserta} Peserta @ ${rp(Number(r.potongan))} = ${rp(Number(r.nominal))}` : '');
  const noRek = r.metode === 'tunai' ? 'Tunai (serah terima)' : [r.bank_nama, r.bank_atas_nama, r.bank_rekening].filter(Boolean).join(' ');
  return {
    jenis: j, nomor: r.nomor, tanggal: tgl(r.diterima_at ?? r.created_at), kategori, perihal: perihal.replace(/\s+/g, ' ').trim(),
    jumlah: uang(cair ? r.cair_nominal : r.nominal), diajukan: uang(r.nominal), dicairkan: cair ? uang(r.cair_nominal) : null, tglCair: tgl(r.cair_tanggal),
    pic: r.cair_nama || r.verifikasi_nama || '', status: r.status as string, statusLabel: labelBaris(j, r.status), noRek,
    // kolom rinci untuk sheet per jenis (hanya di Excel; tidak dikirim ke browser)
    pengaju: r.pengaju_nama, nik: r.pengaju_nik, divisi: r.divisi, kebutuhan: r.nama_kebutuhan, keterangan: r.keterangan, kategoriBiaya: r.kategori ?? '',
    penerima: r.penerima_nama, kompetisi: r.kompetisi, sekolah: r.sekolah, kota: r.kota, provinsi: r.provinsi, peserta: r.jumlah_peserta == null ? null : Number(r.jumlah_peserta),
    potongan: r.potongan == null ? null : uang(r.potongan), metode: r.metode, alasan: r.alasan, rekeningSumber: r.rekening_sumber ?? '', lpjTotal: r.lpj_total == null ? null : uang(r.lpj_total),
    bankNama: r.bank_nama, bankRekening: r.bank_rekening, bankAtasNama: r.bank_atas_nama, selesai: tgl(r.selesai_at),
  };
}
export type BarisLaporan = ReturnType<typeof baris>;

async function hitungLaporan(jenis: JenisLap, m: Record<string, unknown>, denganDaftar: boolean) {
  const per = bacaPeriode(m), LBL = labelStatus(jenis);
  const T = 'COALESCE(p.diterima_at, p.created_at)', N = 'p.nominal';
  const w: string[] = jenis === 'semua' ? [] : ['p.jenis_lap=?'], p: unknown[] = jenis === 'semua' ? [] : [jenis];
  if (per.dari) { w.push(`${T} >= ?`); p.push(per.dari); }
  if (per.sampai) { w.push(`${T} < DATE_ADD(?, INTERVAL 1 DAY)`); p.push(per.sampai); }
  const where = w.length ? 'WHERE ' + w.join(' AND ') : 'WHERE 1=1';

  const k = await q1(`SELECT COUNT(*) n, COALESCE(SUM(${N}),0) masuk,
      SUM(p.cair_nominal IS NOT NULL) n_cair, COALESCE(SUM(p.cair_nominal),0) cair,
      SUM(p.status IN ${ANTREAN}) n_antre, COALESCE(SUM(CASE WHEN p.status IN ${ANTREAN} THEN ${N} END),0) antre,
      SUM(p.status IN ${GUGUR}) n_gugur, COALESCE(SUM(CASE WHEN p.status IN ${GUGUR} THEN ${N} END),0) gugur,
      SUM(p.status='ditolak') n_tolak,
      AVG(CASE WHEN p.cair_tanggal IS NOT NULL THEN GREATEST(0, DATEDIFF(p.cair_tanggal, DATE(${T}))) END) rata_hari,
      MIN(DATE(${T})) awal, MAX(DATE(${T})) akhir,
      COALESCE(SUM(CASE WHEN p.jenis_lap='cashback' AND p.status NOT IN ${GUGUR} THEN p.jumlah_peserta END),0) peserta,
      SUM(p.status IN ('lpj','lpj_review')) n_lpj, COALESCE(SUM(CASE WHEN p.status IN ('lpj','lpj_review') THEN p.cair_nominal END),0) lpj
      FROM ${UNION} ${where}`, p);
  const ringkasan = {
    jumlah: angka(k?.n), masuk: uang(k?.masuk),
    dicairkan: { n: angka(k?.n_cair), nominal: uang(k?.cair) },
    antrean: { n: angka(k?.n_antre), nominal: uang(k?.antre) },
    gugur: { n: angka(k?.n_gugur), nominal: uang(k?.gugur), ditolak: angka(k?.n_tolak) },
    rataHari: k?.rata_hari == null ? null : Math.round(Number(k.rata_hari) * 10) / 10,
    peserta: jenis === 'cashback' ? angka(k?.peserta) : undefined,
    lpj: jenis === 'dana' || jenis === 'semua' ? { n: angka(k?.n_lpj), nominal: uang(k?.lpj) } : undefined,
  };

  /* per jenis (untuk "semua"): angka tiap jenis berdampingan */
  const perJenis = jenis !== 'semua' ? undefined : (await q(`SELECT p.jenis_lap j, COUNT(*) n, COALESCE(SUM(${N}),0) masuk, SUM(p.cair_nominal IS NOT NULL) n_cair,
      COALESCE(SUM(p.cair_nominal),0) cair, SUM(p.status IN ${ANTREAN}) n_antre, COALESCE(SUM(CASE WHEN p.status IN ${ANTREAN} THEN ${N} END),0) antre, SUM(p.status IN ${GUGUR}) n_gugur
      FROM ${UNION} ${where} GROUP BY p.jenis_lap`, p))
    .map((r) => ({ jenis: r.j as JenisData, nama: NAMA_JENIS[r.j as JenisData], n: angka(r.n), masuk: uang(r.masuk), nCair: angka(r.n_cair), dicairkan: uang(r.cair),
      nAntre: angka(r.n_antre), antrean: uang(r.antre), nGugur: angka(r.n_gugur) }))
    .sort((a, b) => ['dana', 'refund', 'cashback'].indexOf(a.jenis) - ['dana', 'refund', 'cashback'].indexOf(b.jenis));

  /* tren: per hari bila rentang ≤ 62 hari, selain itu per bulan; ember kosong tetap ditampilkan */
  const awal = per.dari || (k?.awal ? String(k.awal).slice(0, 10) : ''), akhir = per.sampai || (k?.akhir ? String(k.akhir).slice(0, 10) : '');
  const harian = !!(awal && akhir && selisihHari(awal, akhir) <= 62);
  const fmt = harian ? '%Y-%m-%d' : '%Y-%m';
  const rTren = await q(`SELECT DATE_FORMAT(${T}, '${fmt}') e, COUNT(*) n, COALESCE(SUM(${N}),0) masuk, COALESCE(SUM(p.cair_nominal),0) cair
      FROM ${UNION} ${where} GROUP BY e ORDER BY e`, p);
  const peta = new Map(rTren.map((r) => [String(r.e), r]));
  const ember: string[] = [];
  if (awal && akhir) {
    if (harian) for (let t = awal; t <= akhir && ember.length < 400; t = geser(t, 1)) ember.push(t);
    else for (let [y, b] = awal.slice(0, 7).split('-').map(Number); `${y}-${String(b).padStart(2, '0')}` <= akhir.slice(0, 7) && ember.length < 240; b === 12 ? (y++, b = 1) : b++) ember.push(`${y}-${String(b).padStart(2, '0')}`);
  }
  const satuTahun = ember.length > 0 && ember[0].slice(0, 4) === ember[ember.length - 1].slice(0, 4);
  const tren = ember.map((e) => {
    const r = peta.get(e), [y, b, d] = e.split('-').map(Number);
    return { kunci: e, label: harian ? `${d} ${BULAN[b - 1]}` : satuTahun ? BULAN[b - 1] : `${BULAN[b - 1]} ${String(y).slice(2)}`,
      labelPanjang: harian ? tglTeks(e) : `${BULAN_PANJANG[b - 1]} ${y}`, n: angka(r?.n), masuk: uang(r?.masuk), dicairkan: uang(r?.cair) };
  });

  const status = (await q(`SELECT p.status, COUNT(*) n, COALESCE(SUM(${N}),0) t FROM ${UNION} ${where} GROUP BY p.status`, p))
    .map((r) => ({ status: String(r.status), label: LBL[r.status] ?? r.status, n: angka(r.n), nominal: uang(r.t) }))
    .sort((a, b) => Object.keys(LBL).indexOf(a.status) - Object.keys(LBL).indexOf(b.status));

  /* rincian per kelompok: hanya pengajuan yang tidak ditolak / dibatalkan */
  const sah = `${where} AND p.status NOT IN ${GUGUR}`;
  const grup = async (kolom: string, kosong: string, ekstra = '', tambahan = '') => (await q(`SELECT COALESCE(NULLIF(TRIM(${kolom}),''), '${kosong}') g, COUNT(*) n, COALESCE(SUM(${N}),0) t ${ekstra ? `, COALESCE(SUM(${ekstra}),0) x` : ''}
      FROM ${UNION} ${sah}${tambahan} GROUP BY g ORDER BY t DESC, n DESC LIMIT 200`, p)).map((r) => ({ nama: String(r.g), n: angka(r.n), nominal: uang(r.t), ...(ekstra ? { ekstra: angka(r.x) } : {}) }));
  const rincianPenuh: Rincian[] = jenis === 'dana' ? [
    { kunci: 'divisi', judul: 'Per divisi', baris: await grup('p.divisi', 'Tanpa divisi') },
    { kunci: 'kategori', judul: 'Per kategori biaya', baris: await grup('p.kategori', 'Belum dikategorikan') },
    { kunci: 'pengaju', judul: 'Pengaju terbesar', baris: await grup('p.pengaju_nama', 'Tanpa nama') },
  ] : jenis === 'refund' ? [
    { kunci: 'kompetisi', judul: 'Per kompetisi', baris: await grup('p.kompetisi', 'Tanpa kompetisi') },
    { kunci: 'divisi', judul: 'Per divisi pengaju', baris: await grup('p.divisi', 'Tanpa divisi') },
    { kunci: 'pengaju', judul: 'Per pengaju', baris: await grup('p.pengaju_nama', 'Tanpa nama') },
  ] : jenis === 'cashback' ? [
    { kunci: 'kompetisi', judul: 'Per kompetisi', satuan: 'peserta', baris: await grup('p.kompetisi', 'Tanpa kompetisi', 'p.jumlah_peserta') },
    { kunci: 'provinsi', judul: 'Per provinsi', satuan: 'peserta', baris: await grup('p.provinsi', 'Tanpa provinsi', 'p.jumlah_peserta') },
    { kunci: 'sekolah', judul: 'Sekolah terbesar', satuan: 'peserta', baris: await grup('p.sekolah', 'Tanpa sekolah', 'p.jumlah_peserta') },
  ] : [
    { kunci: 'jenis', judul: 'Per jenis pengajuan', baris: await grup("CASE p.jenis_lap WHEN 'dana' THEN 'Pengajuan Dana' WHEN 'refund' THEN 'Refund' ELSE 'Cashback' END", '-') },
    { kunci: 'divisi', judul: 'Per divisi', baris: await grup('p.divisi', 'Tanpa divisi') },
    { kunci: 'kompetisi', judul: 'Refund & cashback per kompetisi', baris: await grup('p.kompetisi', 'Tanpa kompetisi', '', " AND p.jenis_lap<>'dana'") },
  ];
  const rincian = rincianPenuh.map((r) => ({ ...r, baris: r.kunci === 'pengaju' || r.kunci === 'sekolah' ? r.baris.slice(0, 8) : lipat(r.baris) }));

  let daftar: BarisLaporan[] | undefined, daftarTerpotong = false;
  if (denganDaftar) {
    const l = await q(`SELECT p.* FROM ${UNION} ${where} ORDER BY ${T}, p.jenis_lap, p.id LIMIT ${MAKS_DAFTAR + 1}`, p);
    daftarTerpotong = l.length > MAKS_DAFTAR;
    daftar = l.slice(0, MAKS_DAFTAR).map(baris);
  }
  return { jenis, nama: NAMA_LAP[jenis], periode: per, harian, ringkasan, perJenis, tren, status, rincian, rincianPenuh, daftar, daftarTerpotong, dibuat: sekarangSql() };
}
export type HasilLaporan = Awaited<ReturnType<typeof hitungLaporan>>;

export const aksiLaporan: KumpulanAksi = {
  async lap_pengajuan(m) {
    const u = await need();
    const jenis = jenisSah(m), denganDaftar = !!m.daftar;
    const L = await hitungLaporan(jenis, m, denganDaftar);
    if (denganDaftar) await logAksi(u, 'laporan_pdf', 'laporan', null, `${L.nama} · ${L.periode.label}`);
    const { rincianPenuh: _, daftar, ...hasil } = L;
    // ke browser (PDF) hanya kolom tampilan; rekening penerima tidak ikut
    return { ...hasil, daftar: daftar?.map((x) => ({ jenis: x.jenis, nomor: x.nomor, tanggal: x.tanggal, kategori: x.kategori, perihal: x.perihal, jumlah: x.jumlah,
      diajukan: x.diajukan, dicairkan: x.dicairkan, pic: x.pic, statusLabel: x.statusLabel })) };
  },
  async lap_excel(m) {
    const u = await need();
    const jenis = jenisSah(m);
    const L = await hitungLaporan(jenis, m, true);
    const isi = await bukuLaporan(L, u.nama);
    await logAksi(u, 'laporan_excel', 'laporan', null, `${L.nama} · ${L.periode.label}`);
    const nama = `Laporan ${L.nama} ${L.periode.dari || 'awal'} sd ${L.periode.sampai || L.dibuat.slice(0, 10)}.xlsx`;
    return new Response(new Uint8Array(isi), { headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${nama.replace(/[^A-Za-z0-9._-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nama)}`,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    } });
  },
};
