/* Analisis & laporan pengajuan (Pengajuan Dana, Refund, Cashback).
   lap_pengajuan → angka ringkasan, tren, sebaran status, rincian per kelompok (+ daftar bila diminta, untuk PDF)
   lap_excel     → berkas .xlsx berisi Ringkasan, Tren, Rincian, dan Daftar pengajuan pada periode itu.
   Periode memakai tanggal pengajuan masuk ke FINS (diterima_at). */
import { q, q1, type Baris } from '@/lib/db';
import { gagal, s } from '@/lib/http';
import { logAksi, need, type User } from '@/lib/aturan';
import { POLA_TGL, sekarangSql } from '@/lib/waktu';
import * as XLSX from 'xlsx';
import { LABEL_STATUS } from './pengajuan';
import { LABEL_KLAIM } from './klaim';
import type { KumpulanAksi } from '../daftar';

type Jenis = 'dana' | 'refund' | 'cashback';
const NAMA: Record<Jenis, string> = { dana: 'Pengajuan Dana', refund: 'Pengajuan Refund', cashback: 'Pengajuan Cashback' };
/* status sebelum uang keluar = antrean; ditolak & batal = gugur */
const ANTREAN = "('verifikasi','revisi','direktur','pencairan')";
const GUGUR = "('ditolak','batal')";
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const BULAN_PANJANG = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const MAKS_DAFTAR = 5000;

const uang = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;
const angka = (n: unknown) => Number(n ?? 0) || 0;
const jenisSah = (m: Record<string, unknown>): Jenis => {
  const j = s(m, 'jenis');
  return j === 'dana' || j === 'refund' || j === 'cashback' ? j : gagal('Jenis laporan tidak sah');
};
const tglTeks = (t: string) => { const [y, b, d] = t.split('-').map(Number); return `${d} ${BULAN_PANJANG[b - 1]} ${y}`; };
const geser = (t: string, hari: number) => { const d = new Date(t + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + hari); return d.toISOString().slice(0, 10); };
const selisihHari = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

function sumber(jenis: Jenis) {
  return jenis === 'dana'
    ? { dari: 'pengajuan_dana p LEFT JOIN kategori_biaya k ON k.id=p.kategori_id', nominal: 'p.total', syarat: ['1=1'], param: [] as unknown[], label: LABEL_STATUS as Record<string, string> }
    : { dari: 'klaim p', nominal: 'p.nominal', syarat: ['p.jenis=?'], param: [jenis] as unknown[], label: LABEL_KLAIM };
}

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

type Kelompok = { nama: string; n: number; nominal: number; ekstra?: number };
type Rincian = { kunci: string; judul: string; satuan?: string; baris: Kelompok[] };

/* 8 teratas + "Lainnya" agar grafik tetap terbaca */
function lipat(l: Kelompok[], maks = 8): Kelompok[] {
  if (l.length <= maks) return l;
  const atas = l.slice(0, maks - 1), sisa = l.slice(maks - 1);
  return [...atas, { nama: `Lainnya (${sisa.length})`, n: sisa.reduce((a, x) => a + x.n, 0), nominal: uang(sisa.reduce((a, x) => a + x.nominal, 0)),
    ekstra: sisa.some((x) => x.ekstra != null) ? sisa.reduce((a, x) => a + (x.ekstra ?? 0), 0) : undefined }];
}

async function hitungLaporan(jenis: Jenis, m: Record<string, unknown>, denganDaftar: boolean) {
  const S = sumber(jenis), per = bacaPeriode(m);
  const T = 'COALESCE(p.diterima_at, p.created_at)';
  const w = [...S.syarat], p = [...S.param];
  if (per.dari) { w.push(`${T} >= ?`); p.push(per.dari); }
  if (per.sampai) { w.push(`${T} < DATE_ADD(?, INTERVAL 1 DAY)`); p.push(per.sampai); }
  const where = 'WHERE ' + w.join(' AND ');
  const N = S.nominal;

  const k = await q1(`SELECT COUNT(*) n, COALESCE(SUM(${N}),0) masuk,
      SUM(p.cair_nominal IS NOT NULL) n_cair, COALESCE(SUM(p.cair_nominal),0) cair,
      SUM(p.status IN ${ANTREAN}) n_antre, COALESCE(SUM(CASE WHEN p.status IN ${ANTREAN} THEN ${N} END),0) antre,
      SUM(p.status IN ${GUGUR}) n_gugur, COALESCE(SUM(CASE WHEN p.status IN ${GUGUR} THEN ${N} END),0) gugur,
      SUM(p.status='ditolak') n_tolak,
      AVG(CASE WHEN p.cair_tanggal IS NOT NULL THEN GREATEST(0, DATEDIFF(p.cair_tanggal, DATE(${T}))) END) rata_hari,
      MIN(DATE(${T})) awal, MAX(DATE(${T})) akhir
      ${jenis === 'cashback' ? `, COALESCE(SUM(CASE WHEN p.status NOT IN ${GUGUR} THEN p.jumlah_peserta END),0) peserta` : ''}
      ${jenis === 'dana' ? `, SUM(p.status IN ('lpj','lpj_review')) n_lpj, COALESCE(SUM(CASE WHEN p.status IN ('lpj','lpj_review') THEN p.cair_nominal END),0) lpj` : ''}
      FROM ${S.dari} ${where}`, p);
  const ringkasan = {
    jumlah: angka(k?.n), masuk: uang(k?.masuk),
    dicairkan: { n: angka(k?.n_cair), nominal: uang(k?.cair) },
    antrean: { n: angka(k?.n_antre), nominal: uang(k?.antre) },
    gugur: { n: angka(k?.n_gugur), nominal: uang(k?.gugur), ditolak: angka(k?.n_tolak) },
    rataHari: k?.rata_hari == null ? null : Math.round(Number(k.rata_hari) * 10) / 10,
    peserta: jenis === 'cashback' ? angka(k?.peserta) : undefined,
    lpj: jenis === 'dana' ? { n: angka(k?.n_lpj), nominal: uang(k?.lpj) } : undefined,
  };

  /* tren: per hari bila rentang ≤ 62 hari, selain itu per bulan; ember kosong tetap ditampilkan */
  const awal = per.dari || (k?.awal ? String(k.awal).slice(0, 10) : ''), akhir = per.sampai || (k?.akhir ? String(k.akhir).slice(0, 10) : '');
  const harian = !!(awal && akhir && selisihHari(awal, akhir) <= 62);
  const fmt = harian ? '%Y-%m-%d' : '%Y-%m';
  const rTren = await q(`SELECT DATE_FORMAT(${T}, '${fmt}') e, COUNT(*) n, COALESCE(SUM(${N}),0) masuk, COALESCE(SUM(p.cair_nominal),0) cair
      FROM ${S.dari} ${where} GROUP BY e ORDER BY e`, p);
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

  const status = (await q(`SELECT p.status, COUNT(*) n, COALESCE(SUM(${N}),0) t FROM ${S.dari} ${where} GROUP BY p.status`, p))
    .map((r) => ({ status: String(r.status), label: S.label[r.status] ?? r.status, n: angka(r.n), nominal: uang(r.t) }))
    .sort((a, b) => Object.keys(S.label).indexOf(a.status) - Object.keys(S.label).indexOf(b.status));

  /* rincian per kelompok: hanya pengajuan yang tidak ditolak / dibatalkan */
  const sah = `${where} AND p.status NOT IN ${GUGUR}`;
  const grup = async (kolom: string, kosong: string, ekstra = '') => (await q(`SELECT COALESCE(NULLIF(TRIM(${kolom}),''), '${kosong}') g, COUNT(*) n, COALESCE(SUM(${N}),0) t ${ekstra ? `, COALESCE(SUM(${ekstra}),0) x` : ''}
      FROM ${S.dari} ${sah} GROUP BY g ORDER BY t DESC, n DESC LIMIT 200`, p)).map((r) => ({ nama: String(r.g), n: angka(r.n), nominal: uang(r.t), ...(ekstra ? { ekstra: angka(r.x) } : {}) }));
  const rincianPenuh: Rincian[] = jenis === 'dana' ? [
    { kunci: 'divisi', judul: 'Per divisi', baris: await grup('p.divisi', 'Tanpa divisi') },
    { kunci: 'kategori', judul: 'Per kategori biaya', baris: await grup('k.nama', 'Belum dikategorikan') },
    { kunci: 'pengaju', judul: 'Pengaju terbesar', baris: await grup('p.pengaju_nama', 'Tanpa nama') },
  ] : jenis === 'refund' ? [
    { kunci: 'kompetisi', judul: 'Per kompetisi', baris: await grup('p.kompetisi', 'Tanpa kompetisi') },
    { kunci: 'divisi', judul: 'Per divisi pengaju', baris: await grup('p.divisi', 'Tanpa divisi') },
    { kunci: 'pengaju', judul: 'Per pengaju', baris: await grup('p.pengaju_nama', 'Tanpa nama') },
  ] : [
    { kunci: 'kompetisi', judul: 'Per kompetisi', satuan: 'peserta', baris: await grup('p.kompetisi', 'Tanpa kompetisi', 'p.jumlah_peserta') },
    { kunci: 'provinsi', judul: 'Per provinsi', satuan: 'peserta', baris: await grup('p.provinsi', 'Tanpa provinsi', 'p.jumlah_peserta') },
    { kunci: 'sekolah', judul: 'Sekolah terbesar', satuan: 'peserta', baris: await grup('p.sekolah', 'Tanpa sekolah', 'p.jumlah_peserta') },
  ];
  const rincian = rincianPenuh.map((r) => ({ ...r, baris: r.kunci === 'pengaju' || r.kunci === 'sekolah' ? r.baris.slice(0, 8) : lipat(r.baris) }));

  let daftar: Baris[] | undefined, daftarTerpotong = false;
  if (denganDaftar) {
    const kol = jenis === 'dana'
      ? `p.nomor, ${T} masuk, p.pengaju_nama, p.pengaju_nik, p.divisi, p.nama_kebutuhan, k.nama kategori, p.total nominal, p.status, p.cair_nominal, p.cair_tanggal, p.lpj_total, p.selesai_at`
      : `p.nomor, ${T} masuk, p.pengaju_nama, p.pengaju_nik, p.divisi, p.penerima_nama, p.kompetisi, p.sekolah, p.provinsi, p.kota, p.jumlah_peserta, p.potongan, p.metode,
         p.nominal, p.status, p.cair_nominal, p.cair_tanggal, p.selesai_at`;
    const l = await q(`SELECT ${kol} FROM ${S.dari} ${where} ORDER BY ${T}, p.id LIMIT ${MAKS_DAFTAR + 1}`, p);
    daftarTerpotong = l.length > MAKS_DAFTAR;
    daftar = l.slice(0, MAKS_DAFTAR).map((r) => ({ ...r, statusLabel: S.label[r.status] ?? r.status }));
  }
  return { jenis, nama: NAMA[jenis], periode: per, harian, ringkasan, tren, status, rincian, rincianPenuh, daftar, daftarTerpotong, dibuat: sekarangSql() };
}

/* ---------------- Excel ---------------- */
const RP = '"Rp"#,##0;[Red]-"Rp"#,##0';
function lembar(baris: unknown[][], lebar: number[], kolomUang: number[] = [], mulai = 0, saring = false) {
  const ws = XLSX.utils.aoa_to_sheet(baris);
  ws['!cols'] = lebar.map((w) => ({ wch: w }));
  const r = XLSX.utils.decode_range(ws['!ref'] ?? 'A1');
  for (let y = mulai; y <= r.e.r; y++) for (const x of kolomUang) {
    const c = ws[XLSX.utils.encode_cell({ r: y, c: x })];
    if (c && c.t === 'n') c.z = RP;
  }
  if (saring && r.e.r > mulai) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: mulai - 1, c: 0 }, e: { r: r.e.r, c: r.e.c } }) };
  return ws;
}
const tgl = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : '');
const persen = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);

function bukuExcel(L: Awaited<ReturnType<typeof hitungLaporan>>, u: User) {
  const wb = XLSX.utils.book_new(), R = L.ringkasan;
  const kepala = [[`Laporan ${L.nama} — Yayasan Pendidikan POSI`], [`Periode: ${L.periode.label}`], [`Dibuat: ${L.dibuat} WIB oleh ${u.nama}`], []];
  const kpi: unknown[][] = [
    ['Ringkasan', 'Jumlah', 'Nominal', 'Persen dari masuk'],
    ['Pengajuan masuk', R.jumlah, R.masuk, R.jumlah ? 100 : 0],
    ['Sudah dicairkan', R.dicairkan.n, R.dicairkan.nominal, persen(R.dicairkan.n, R.jumlah)],
    ['Antrean (belum dicairkan)', R.antrean.n, R.antrean.nominal, persen(R.antrean.n, R.jumlah)],
    ['Ditolak / dibatalkan', R.gugur.n, R.gugur.nominal, persen(R.gugur.n, R.jumlah)],
  ];
  if (R.lpj) kpi.push(['Sudah cair, menunggu LPJ', R.lpj.n, R.lpj.nominal, persen(R.lpj.n, R.jumlah)]);
  kpi.push([], ['Rata-rata waktu sampai cair (hari)', R.rataHari ?? '-']);
  if (R.peserta != null) kpi.push(['Total peserta (cashback sah)', R.peserta]);
  const statusBaris = [[], ['Sebaran status', 'Jumlah', 'Nominal'], ...L.status.map((x) => [x.label, x.n, x.nominal])];
  XLSX.utils.book_append_sheet(wb, lembar([...kepala, ...kpi, ...statusBaris], [38, 12, 20, 18], [2], kepala.length), 'Ringkasan');

  XLSX.utils.book_append_sheet(wb, lembar([[L.harian ? 'Tanggal' : 'Bulan', 'Jumlah pengajuan', 'Nominal masuk', 'Nominal dicairkan'],
    ...L.tren.map((t) => [t.labelPanjang, t.n, t.masuk, t.dicairkan]),
    ['Total', L.tren.reduce((a, t) => a + t.n, 0), uang(L.tren.reduce((a, t) => a + t.masuk, 0)), uang(L.tren.reduce((a, t) => a + t.dicairkan, 0))]], [22, 18, 20, 20], [2, 3], 1), 'Tren');

  const rinci: unknown[][] = [['Rincian di bawah tidak termasuk pengajuan yang ditolak / dibatalkan.'], []];
  for (const r of L.rincianPenuh) {
    rinci.push([r.judul, 'Jumlah', 'Nominal', ...(r.satuan ? ['Peserta'] : [])]);
    r.baris.forEach((b) => rinci.push([b.nama, b.n, b.nominal, ...(r.satuan ? [b.ekstra ?? 0] : [])]));
    rinci.push([]);
  }
  XLSX.utils.book_append_sheet(wb, lembar(rinci, [44, 10, 20, 10], [2], 2), 'Rincian');

  const d = L.daftar ?? [];
  const daftar = L.jenis === 'dana'
    ? [['Nomor', 'Tanggal masuk', 'Pengaju', 'NIK', 'Divisi', 'Kebutuhan', 'Kategori', 'Nominal diajukan', 'Status', 'Nominal dicairkan', 'Tanggal cair', 'Total LPJ', 'Tanggal selesai'],
      ...d.map((x) => [x.nomor, tgl(x.masuk), x.pengaju_nama, x.pengaju_nik, x.divisi, x.nama_kebutuhan, x.kategori ?? '', uang(x.nominal), x.statusLabel,
        x.cair_nominal == null ? '' : uang(x.cair_nominal), tgl(x.cair_tanggal), x.lpj_total == null ? '' : uang(x.lpj_total), tgl(x.selesai_at)])]
    : [['Nomor', 'Tanggal masuk', 'Pengaju', 'Divisi', L.jenis === 'refund' ? 'Pemohon' : 'Penerima', 'Kompetisi',
      ...(L.jenis === 'cashback' ? ['Sekolah', 'Provinsi', 'Kota', 'Peserta', 'Potongan / peserta', 'Metode'] : []), 'Nominal', 'Status', 'Nominal dicairkan', 'Tanggal cair', 'Tanggal selesai'],
      ...d.map((x) => [x.nomor, tgl(x.masuk), x.pengaju_nama, x.divisi, x.penerima_nama, x.kompetisi,
        ...(L.jenis === 'cashback' ? [x.sekolah, x.provinsi, x.kota, x.jumlah_peserta ?? '', x.potongan == null ? '' : uang(x.potongan), x.metode === 'tunai' ? 'Tunai' : 'Transfer'] : []),
        uang(x.nominal), x.statusLabel, x.cair_nominal == null ? '' : uang(x.cair_nominal), tgl(x.cair_tanggal), tgl(x.selesai_at)])];
  const lebar = L.jenis === 'dana' ? [18, 13, 26, 14, 18, 36, 22, 18, 26, 18, 13, 16, 14]
    : L.jenis === 'cashback' ? [18, 13, 24, 18, 26, 30, 34, 18, 18, 9, 16, 10, 18, 22, 18, 13, 14] : [18, 13, 24, 18, 26, 30, 18, 22, 18, 13, 14];
  const kolUang = L.jenis === 'dana' ? [7, 9, 11] : L.jenis === 'cashback' ? [10, 12, 14] : [6, 8];
  if (L.daftarTerpotong) daftar.push([], [`Daftar dipotong pada ${MAKS_DAFTAR} baris. Persempit periode untuk melihat semuanya.`]);
  XLSX.utils.book_append_sheet(wb, lembar(daftar, lebar, kolUang, 1, true), 'Daftar');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}

export const aksiLaporan: KumpulanAksi = {
  async lap_pengajuan(m) {
    const u = await need();
    const jenis = jenisSah(m), denganDaftar = !!m.daftar;
    const L = await hitungLaporan(jenis, m, denganDaftar);
    if (denganDaftar) await logAksi(u, 'laporan_pdf', 'laporan', null, `${L.nama} · ${L.periode.label}`);
    const { rincianPenuh: _, ...hasil } = L;
    return hasil;
  },
  async lap_excel(m) {
    const u = await need();
    const jenis = jenisSah(m);
    const L = await hitungLaporan(jenis, m, true);
    const isi = bukuExcel(L, u);
    await logAksi(u, 'laporan_excel', 'laporan', null, `${L.nama} · ${L.periode.label}`);
    const nama = `Laporan ${L.nama} ${L.periode.dari || 'awal'} sd ${L.periode.sampai || L.dibuat.slice(0, 10)}.xlsx`;
    return new Response(new Uint8Array(isi), { headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${nama.replace(/[^A-Za-z0-9._-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nama)}`,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    } });
  },
};
