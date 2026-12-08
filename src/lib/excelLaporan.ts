/* Excel laporan pengajuan (server, exceljs) — tampil rapi & berwarna.
   1. "Laporan"   : format pembukuan Finance — TANGGAL · KATEGORI · PERIHAL · JUMLAH · PIC · STATUS · NO REK (+ baris TOTAL)
   2. "Ringkasan" : angka utama, per jenis (bila semua), sebaran status
   3. "Tren"      : per hari / per bulan
   4. "Rincian"   : per kelompok (divisi, kategori, kompetisi, ...)
   5. Sheet rinci per jenis: Pengajuan Dana / Refund / Cashback (kolom lengkap, bisa difilter) */
import ExcelJS from 'exceljs';
import type { BarisLaporan, HasilLaporan } from '@/server/aksi/laporan';

const W = {
  merah: 'FFE3262B', merahTua: 'FFB71C1C', navy: 'FF0E2A55', biru: 'FF1F4E79', putih: 'FFFFFFFF', hitam: 'FF1F2937', abu: 'FF6B7280',
  garis: 'FFD9DEE7', zebra: 'FFF8FAFD', total: 'FFFFF2CC', judulBg: 'FFFDECEC', ringkasBg: 'FFEAF1F9',
};
const WARNA_JENIS: Record<string, { isi: string; teks: string; nama: string }> = {
  dana: { isi: 'FFDDEBF7', teks: 'FF1F4E79', nama: 'Pengajuan Dana' },
  refund: { isi: 'FFFCE4D6', teks: 'FF9C4A12', nama: 'Refund' },
  cashback: { isi: 'FFE2EFDA', teks: 'FF375623', nama: 'Cashback' },
};
const warnaStatus = (st: string) => (st === 'selesai' ? 'FF2E7D32' : st === 'ditolak' || st === 'batal' ? 'FFC62828' : st === 'lpj' || st === 'lpj_review' ? 'FF6A1B9A' : 'FFB26A00');
const RP = '"Rp"#,##0;[Red]-"Rp"#,##0;"–"';
const tipis = { style: 'thin' as const, color: { argb: W.garis } };
const KOTAK = { top: tipis, left: tipis, bottom: tipis, right: tipis };
const tglExcel = (t: string) => { if (!t) return null; const [y, m, d] = t.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };

type Kolom = { judul: string; lebar: number; nilai: (x: BarisLaporan) => unknown; fmt?: string; rata?: 'left' | 'center' | 'right'; bungkus?: boolean };

function judulSheet(ws: ExcelJS.Worksheet, n: number, judul: string, sub: string[], isi = W.merah) {
  ws.mergeCells(1, 1, 1, n);
  const c = ws.getCell(1, 1);
  c.value = judul; c.font = { name: 'Calibri', size: 16, bold: true, color: { argb: W.putih } };
  c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isi } }; c.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 30;
  sub.forEach((t, k) => {
    ws.mergeCells(2 + k, 1, 2 + k, n);
    const s = ws.getCell(2 + k, 1); s.value = t; s.font = { name: 'Calibri', size: 10.5, italic: k > 0, color: { argb: k ? W.abu : W.hitam }, bold: k === 0 };
    s.alignment = { indent: 1 };
  });
  return 2 + sub.length + 1;   // baris kepala tabel berikutnya
}
function kepalaTabel(ws: ExcelJS.Worksheet, r: number, judul: string[], isi = W.merah) {
  const row = ws.getRow(r);
  judul.forEach((t, k) => {
    const c = row.getCell(k + 1); c.value = t;
    c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: W.putih } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isi } };
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = KOTAK;
  });
  row.height = 24;
}
function sel(c: ExcelJS.Cell, o: { fmt?: string; rata?: 'left' | 'center' | 'right'; bungkus?: boolean; isi?: string; tebal?: boolean; warna?: string } = {}) {
  c.border = KOTAK;
  c.font = { name: 'Calibri', size: 10.5, bold: !!o.tebal, color: { argb: o.warna ?? W.hitam } };
  c.alignment = { vertical: 'top', horizontal: o.rata ?? 'left', wrapText: !!o.bungkus };
  if (o.fmt) c.numFmt = o.fmt;
  if (o.isi) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: o.isi } };
}
/* tabel data + zebra + baris total; mengembalikan nomor baris total */
function tabel(ws: ExcelJS.Worksheet, r0: number, kolom: Kolom[], data: BarisLaporan[], isiKepala: string, totalKolom: number[] = [], warnaKategori?: number) {
  kepalaTabel(ws, r0, kolom.map((k) => k.judul), isiKepala);
  kolom.forEach((k, i) => { ws.getColumn(i + 1).width = k.lebar; });
  let r = r0 + 1;
  for (const x of data) {
    const row = ws.getRow(r), zebra = (r - r0) % 2 === 0 ? W.zebra : undefined;
    kolom.forEach((k, i) => {
      const c = row.getCell(i + 1), v = k.nilai(x);
      c.value = (v === '' || v === undefined ? null : v) as ExcelJS.CellValue;
      sel(c, { fmt: k.fmt, rata: k.rata, bungkus: k.bungkus, isi: zebra });
    });
    if (warnaKategori !== undefined) {
      const wj = WARNA_JENIS[x.jenis], c = row.getCell(warnaKategori + 1);
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: wj.isi } }; c.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: wj.teks } };
    }
    const iStatus = kolom.findIndex((k) => k.judul === 'STATUS' || k.judul === 'Status');
    if (iStatus >= 0) { const c = row.getCell(iStatus + 1); c.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: warnaStatus(x.status) } }; }
    r++;
  }
  if (!data.length) {
    ws.mergeCells(r, 1, r, kolom.length); const c = ws.getCell(r, 1); c.value = 'Tidak ada pengajuan pada periode ini.';
    c.font = { italic: true, color: { argb: W.abu } }; c.alignment = { horizontal: 'center' }; r++;
  }
  const rt = r, row = ws.getRow(rt);
  for (let i = 1; i <= kolom.length; i++) sel(row.getCell(i), { isi: W.total, tebal: true });
  row.getCell(1).value = `TOTAL (${data.length} pengajuan)`;
  for (const i of totalKolom) {
    const huruf = ws.getColumn(i + 1).letter, c = row.getCell(i + 1);
    const hasil = data.reduce((a, x) => a + Number(kolom[i].nilai(x) ?? 0), 0);
    c.value = data.length ? { formula: `SUBTOTAL(9,${huruf}${r0 + 1}:${huruf}${rt - 1})`, result: hasil } : 0;
    c.numFmt = kolom[i].fmt ?? RP; c.alignment = { horizontal: 'right' };
  }
  row.height = 22;
  if (data.length) ws.autoFilter = { from: { row: r0, column: 1 }, to: { row: rt - 1, column: kolom.length } };
  ws.views = [{ state: 'frozen', ySplit: r0, xSplit: 0 }];
  return rt;
}
function kotakKecil(ws: ExcelJS.Worksheet, r: number, judul: string[], data: unknown[][], fmt: (string | undefined)[], isi = W.biru) {
  kepalaTabel(ws, r, judul, isi);
  data.forEach((baris, k) => {
    const row = ws.getRow(r + 1 + k);
    baris.forEach((v, i) => { const c = row.getCell(i + 1); c.value = v as ExcelJS.CellValue; sel(c, { fmt: fmt[i], rata: i ? 'right' : 'left', isi: k % 2 ? W.zebra : undefined, tebal: i === 0 }); });
  });
  return r + 1 + data.length + 1;
}

export async function bukuLaporan(L: HasilLaporan, pembuat: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'FINS · Yayasan Pendidikan POSI'; wb.created = new Date();
  const d = L.daftar ?? [], R = L.ringkasan, persen = (a: number) => (R.jumlah ? a / R.jumlah : 0);
  const sub = [`Yayasan Pendidikan POSI · ${L.nama} · Periode ${L.periode.label}`, `Dibuat ${L.dibuat} WIB oleh ${pembuat}. JUMLAH = nominal dicairkan bila sudah cair, selain itu nominal yang diajukan.`];

  /* 1. Laporan (format pembukuan Finance) */
  const ws = wb.addWorksheet('Laporan', { properties: { tabColor: { argb: W.merah } }, pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
  const KOL: Kolom[] = [
    { judul: 'TANGGAL', lebar: 13, nilai: (x) => tglExcel(x.tanggal), fmt: 'dd/mm/yyyy', rata: 'center' },
    { judul: 'KATEGORI', lebar: 26, nilai: (x) => x.kategori, bungkus: true },
    { judul: 'PERIHAL', lebar: 72, nilai: (x) => x.perihal, bungkus: true },
    { judul: 'JUMLAH', lebar: 16, nilai: (x) => x.jumlah, fmt: RP, rata: 'right' },
    { judul: 'PIC', lebar: 16, nilai: (x) => x.pic, rata: 'center' },
    { judul: 'STATUS', lebar: 24, nilai: (x) => x.statusLabel, bungkus: true },
    { judul: 'NO REK.', lebar: 44, nilai: (x) => x.noRek, bungkus: true },
  ];
  const r0 = judulSheet(ws, KOL.length, `LAPORAN ${L.nama.toUpperCase()}`, sub);
  const rt = tabel(ws, r0, KOL, d, W.merah, [3], 1);
  if (L.daftarTerpotong) ws.getCell(rt + 2, 1).value = `Daftar dipotong pada ${d.length} baris. Persempit periode untuk melihat semuanya.`;
  if (L.jenis === 'semua') {   // keterangan warna kategori
    const rk = rt + 2 + (L.daftarTerpotong ? 1 : 0);
    ws.getCell(rk, 1).value = 'Warna kategori:'; ws.getCell(rk, 1).font = { bold: true, size: 10 };
    (['dana', 'refund', 'cashback'] as const).forEach((j, k) => {
      const c = ws.getCell(rk, 2 + k); c.value = WARNA_JENIS[j].nama; sel(c, { isi: WARNA_JENIS[j].isi, warna: WARNA_JENIS[j].teks, tebal: true, rata: 'center' });
    });
  }

  /* 2. Ringkasan */
  const wr = wb.addWorksheet('Ringkasan', { properties: { tabColor: { argb: W.biru } } });
  [34, 14, 20, 16, 20, 14, 18].forEach((w, i) => { wr.getColumn(i + 1).width = w; });
  let r = judulSheet(wr, 7, `RINGKASAN ${L.nama.toUpperCase()}`, sub.slice(0, 1), W.navy);
  const kpi: unknown[][] = [
    ['Pengajuan masuk', R.jumlah, R.masuk, R.jumlah ? 1 : 0],
    ['Sudah dicairkan', R.dicairkan.n, R.dicairkan.nominal, persen(R.dicairkan.n)],
    ['Antrean (belum dicairkan)', R.antrean.n, R.antrean.nominal, persen(R.antrean.n)],
    ['Ditolak / dibatalkan', R.gugur.n, R.gugur.nominal, persen(R.gugur.n)],
  ];
  if (R.lpj) kpi.push(['Sudah cair, menunggu LPJ', R.lpj.n, R.lpj.nominal, persen(R.lpj.n)]);
  r = kotakKecil(wr, r, ['Keterangan', 'Jumlah', 'Nominal', '% dari masuk'], kpi, [undefined, '#,##0', RP, '0.0%'], W.navy);
  const info: unknown[][] = [['Rata-rata hari dari masuk sampai cair', R.rataHari ?? '–']];
  if (R.peserta != null) info.push(['Total peserta cashback (sah)', R.peserta]);
  r = kotakKecil(wr, r, ['Keterangan lain', 'Nilai'], info, [undefined, '#,##0.0']);
  if (L.perJenis?.length) {
    r = kotakKecil(wr, r, ['Per jenis pengajuan', 'Masuk', 'Nominal masuk', 'Dicairkan', 'Nominal dicairkan', 'Antrean', 'Ditolak / batal'],
      L.perJenis.map((x) => [x.nama, x.n, x.masuk, x.nCair, x.dicairkan, x.nAntre, x.nGugur]), [undefined, '#,##0', RP, '#,##0', RP, '#,##0', '#,##0']);
    L.perJenis.forEach((x, k) => { const c = wr.getCell(r - 1 - L.perJenis!.length + k, 1); const wj = WARNA_JENIS[x.jenis]; sel(c, { isi: wj.isi, warna: wj.teks, tebal: true }); });
  }
  kotakKecil(wr, r, ['Sebaran status', 'Jumlah', 'Nominal'], L.status.map((x) => [x.label, x.n, x.nominal]), [undefined, '#,##0', RP]);

  /* 3. Tren */
  const wt = wb.addWorksheet('Tren', { properties: { tabColor: { argb: 'FF2E7D32' } } });
  [24, 16, 20, 20, 14].forEach((w, i) => { wt.getColumn(i + 1).width = w; });
  r = judulSheet(wt, 5, `TREN ${L.harian ? 'HARIAN' : 'BULANAN'}`, sub.slice(0, 1), W.navy);
  const trenData = L.tren.map((t) => [t.labelPanjang, t.n, t.masuk, t.dicairkan, t.masuk ? t.dicairkan / t.masuk : 0]);
  const rTrenAkhir = kotakKecil(wt, r, [L.harian ? 'Tanggal' : 'Bulan', 'Jumlah pengajuan', 'Nominal masuk', 'Nominal dicairkan', '% dicairkan'], trenData, [undefined, '#,##0', RP, RP, '0%'], W.navy);
  const rowT = wt.getRow(rTrenAkhir - 1); const jT = L.tren.reduce((a, t) => ({ n: a.n + t.n, m: a.m + t.masuk, c: a.c + t.dicairkan }), { n: 0, m: 0, c: 0 });
  ['TOTAL', jT.n, jT.m, jT.c, jT.m ? jT.c / jT.m : 0].forEach((v, i) => { const c = rowT.getCell(i + 1); c.value = v; sel(c, { isi: W.total, tebal: true, rata: i ? 'right' : 'left', fmt: [undefined, '#,##0', RP, RP, '0%'][i] }); });

  /* 4. Rincian per kelompok */
  const wk = wb.addWorksheet('Rincian', { properties: { tabColor: { argb: 'FF6A1B9A' } } });
  [44, 12, 20, 12].forEach((w, i) => { wk.getColumn(i + 1).width = w; });
  r = judulSheet(wk, 4, 'RINCIAN PER KELOMPOK', [sub[0], 'Tidak termasuk pengajuan yang ditolak / dibatalkan.'], W.navy);
  for (const g of L.rincianPenuh) {
    r = kotakKecil(wk, r, [g.judul, 'Jumlah', 'Nominal', ...(g.satuan ? ['Peserta'] : [])], g.baris.map((b) => [b.nama, b.n, b.nominal, ...(g.satuan ? [b.ekstra ?? 0] : [])]),
      [undefined, '#,##0', RP, '#,##0'], 'FF6A1B9A') + 1;
  }

  /* 5. Rinci per jenis */
  const TGL = 'dd/mm/yyyy';
  const umum = (awal: Kolom[], akhir: Kolom[]): Kolom[] => [
    { judul: 'Nomor', lebar: 18, nilai: (x) => x.nomor }, { judul: 'Tanggal masuk', lebar: 13, nilai: (x) => tglExcel(x.tanggal), fmt: TGL, rata: 'center' },
    { judul: 'Pengaju', lebar: 24, nilai: (x) => x.pengaju, bungkus: true }, { judul: 'Divisi', lebar: 18, nilai: (x) => x.divisi },
    ...awal,
    { judul: 'Status', lebar: 24, nilai: (x) => x.statusLabel, bungkus: true },
    { judul: 'Dicairkan', lebar: 16, nilai: (x) => x.dicairkan, fmt: RP, rata: 'right' }, { judul: 'Tanggal cair', lebar: 13, nilai: (x) => tglExcel(x.tglCair), fmt: TGL, rata: 'center' },
    { judul: 'Rekening sumber', lebar: 20, nilai: (x) => x.rekeningSumber }, { judul: 'PIC', lebar: 16, nilai: (x) => x.pic },
    ...akhir,
    { judul: 'Bank penerima', lebar: 14, nilai: (x) => (x.metode === 'tunai' ? 'Tunai' : x.bankNama) }, { judul: 'No. rekening', lebar: 20, nilai: (x) => x.bankRekening },
    { judul: 'Atas nama', lebar: 24, nilai: (x) => x.bankAtasNama },
  ];
  const DEF: Record<string, { judul: string; kolom: Kolom[]; uang: string[] }> = {
    dana: { judul: 'Pengajuan Dana', uang: ['Diajukan', 'Dicairkan', 'Total LPJ'], kolom: umum([
      { judul: 'Kebutuhan', lebar: 30, nilai: (x) => x.kebutuhan, bungkus: true }, { judul: 'Keterangan', lebar: 40, nilai: (x) => x.keterangan, bungkus: true },
      { judul: 'Kategori biaya', lebar: 22, nilai: (x) => x.kategoriBiaya }, { judul: 'Diajukan', lebar: 16, nilai: (x) => x.diajukan, fmt: RP, rata: 'right' },
    ], [{ judul: 'Total LPJ', lebar: 16, nilai: (x) => x.lpjTotal, fmt: RP, rata: 'right' }]) },
    refund: { judul: 'Refund', uang: ['Diajukan', 'Dicairkan'], kolom: umum([
      { judul: 'Pemohon', lebar: 26, nilai: (x) => x.penerima, bungkus: true }, { judul: 'Kompetisi', lebar: 26, nilai: (x) => x.kompetisi, bungkus: true },
      { judul: 'Alasan', lebar: 44, nilai: (x) => x.alasan, bungkus: true }, { judul: 'Diajukan', lebar: 16, nilai: (x) => x.diajukan, fmt: RP, rata: 'right' },
    ], []) },
    cashback: { judul: 'Cashback', uang: ['Diajukan', 'Dicairkan'], kolom: umum([
      { judul: 'Penerima', lebar: 24, nilai: (x) => x.penerima, bungkus: true }, { judul: 'Sekolah', lebar: 30, nilai: (x) => x.sekolah, bungkus: true },
      { judul: 'Kota', lebar: 18, nilai: (x) => x.kota }, { judul: 'Provinsi', lebar: 18, nilai: (x) => x.provinsi },
      { judul: 'Kompetisi', lebar: 26, nilai: (x) => x.kompetisi, bungkus: true }, { judul: 'Peserta', lebar: 10, nilai: (x) => x.peserta, fmt: '#,##0', rata: 'right' },
      { judul: 'Potongan / peserta', lebar: 16, nilai: (x) => x.potongan, fmt: RP, rata: 'right' }, { judul: 'Diajukan', lebar: 16, nilai: (x) => x.diajukan, fmt: RP, rata: 'right' },
    ], [{ judul: 'Metode', lebar: 10, nilai: (x) => (x.metode === 'tunai' ? 'Tunai' : 'Transfer'), rata: 'center' }]) },
  };
  for (const j of (L.jenis === 'semua' ? ['dana', 'refund', 'cashback'] : [L.jenis]) as string[]) {
    const def = DEF[j], wj = WARNA_JENIS[j], data = d.filter((x) => x.jenis === j);
    const sh = wb.addWorksheet(def.judul, { properties: { tabColor: { argb: wj.teks } }, pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
    const a = judulSheet(sh, def.kolom.length, `RINCIAN ${def.judul.toUpperCase()}`, sub.slice(0, 1), W.navy);
    tabel(sh, a, def.kolom, data, W.biru, def.kolom.map((k, i) => (def.uang.includes(k.judul) ? i : -1)).filter((i) => i >= 0));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
