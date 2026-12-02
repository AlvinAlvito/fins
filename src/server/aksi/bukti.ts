/* Unduh bukti (ZIP) dan hapus pengajuan — berlaku untuk Pengajuan Dana, Refund, Cashback.
   lap_bukti_zip : semua lampiran pengajuan pada filter daftar yang sedang dipakai, dalam dua folder:
                   "Bukti TF" (bukti transfer dari Finance) dan "Bukti Pengajuan" (lampiran dari pengaju).
   pd_hapus / kl_hapus : hanya Super Admin. Ikut dihapus: lampiran (beserta berkasnya), riwayat, transaksi kas
                   pencairan (mutasi bank yang sudah dicocokkan dikembalikan ke "baru"), pesan integrasi yang belum terkirim.
                   HRIS diberi tahu agar salinan pengajuannya juga dihapus. Isi lama disimpan di log aktivitas. */
import { unlink } from 'node:fs/promises';
import { exec, q, q1, transaksi, type Baris } from '@/lib/db';
import { gagal, i, s } from '@/lib/http';
import { logAksi, need } from '@/lib/aturan';
import { bacaBerkas, jalurAman } from '@/lib/berkas';
import { antrekan } from '@/lib/integrasi';
import { POLA_TGL, sekarangSql } from '@/lib/waktu';
import { buatZip } from '@/lib/zip';
import { STATUS } from './pengajuan';
import { STATUS_KLAIM } from './klaim';
import type { KumpulanAksi } from '../daftar';

type Jenis = 'dana' | 'refund' | 'cashback';
const NAMA: Record<Jenis, string> = { dana: 'Pengajuan Dana', refund: 'Pengajuan Refund', cashback: 'Pengajuan Cashback' };
const MAKS_ZIP = 250 * 1024 * 1024;
const jenisSah = (m: Record<string, unknown>): Jenis => {
  const j = s(m, 'jenis');
  return j === 'dana' || j === 'refund' || j === 'cashback' ? j : gagal('Jenis tidak sah');
};
const aman = (t: unknown, maks = 60) => String(t ?? '').replace(/[\\/:*?"<>|\r\n\t]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, maks);

/* filter sama persis dengan daftar (status, divisi, kompetisi, per hari / per bulan, pencarian) */
function saring(jenis: Jenis, m: Record<string, unknown>) {
  const w: string[] = [], p: unknown[] = [];
  if (jenis !== 'dana') { w.push('p.jenis=?'); p.push(jenis); }
  const st = s(m, 'status'), daftarStatus = (jenis === 'dana' ? STATUS : STATUS_KLAIM) as readonly string[];
  if (st === 'aktif') w.push("p.status NOT IN ('selesai','ditolak','batal')");
  else if (daftarStatus.includes(st)) { w.push('p.status=?'); p.push(st); }
  if (s(m, 'divisi')) { w.push('p.divisi=?'); p.push(s(m, 'divisi')); }
  if (jenis !== 'dana' && s(m, 'kompetisi')) { w.push('p.kompetisi=?'); p.push(s(m, 'kompetisi')); }
  const tanggal = s(m, 'tanggal'), bulan = s(m, 'bulan');
  if (POLA_TGL.test(tanggal)) { w.push('p.diterima_at >= ? AND p.diterima_at < DATE_ADD(?, INTERVAL 1 DAY)'); p.push(tanggal, tanggal); }
  else if (/^\d{4}-\d{2}$/.test(bulan)) { w.push('p.diterima_at >= ? AND p.diterima_at < DATE_ADD(?, INTERVAL 1 MONTH)'); p.push(bulan + '-01', bulan + '-01'); }
  const cari = s(m, 'cari').slice(0, 100);
  if (cari) {
    const k = '%' + cari.replace(/[\\%_]/g, '\\$&') + '%';
    if (jenis === 'dana') { w.push('(p.nomor LIKE ? OR p.pengaju_nama LIKE ? OR p.pengaju_nik LIKE ? OR p.nama_kebutuhan LIKE ? OR p.keterangan LIKE ? OR p.divisi LIKE ?)'); p.push(k, k, k, k, k, k); }
    else { w.push('(p.nomor LIKE ? OR p.pengaju_nama LIKE ? OR p.penerima_nama LIKE ? OR p.kompetisi LIKE ? OR p.sekolah LIKE ? OR p.kota LIKE ? OR p.penerima_hp LIKE ?)'); p.push(k, k, k, k, k, k, k); }
  }
  return { where: w.length ? 'WHERE ' + w.join(' AND ') : '', p, label: POLA_TGL.test(tanggal) ? tanggal : /^\d{4}-\d{2}$/.test(bulan) ? bulan : 'semua-tanggal' };
}

/* berkas dihapus dari disk hanya bila tidak dipakai lampiran lain */
async function buangBerkas(paths: string[]) {
  for (const rel of new Set(paths)) {
    const r = await q1('SELECT (SELECT COUNT(*) FROM pengajuan_lampiran WHERE path=?) + (SELECT COUNT(*) FROM klaim_lampiran WHERE path=?) n', [rel, rel]);
    if (Number(r?.n ?? 0) > 0) continue;
    const abs = jalurAman(rel);
    if (abs) await unlink(abs).catch(() => {});
  }
}

async function hapus(jenis: 'dana' | 'klaim', m: Record<string, unknown>) {
  const u = await need();
  if (u.peran !== 'superadmin') gagal('Hanya Super Admin yang dapat menghapus pengajuan', 403);
  const id = i(m, 'id');
  const tabel = jenis === 'dana' ? 'pengajuan_dana' : 'klaim', tLamp = jenis === 'dana' ? 'pengajuan_lampiran' : 'klaim_lampiran';
  const kolLamp = jenis === 'dana' ? 'pengajuan_id' : 'klaim_id', kolTrx = jenis === 'dana' ? 'pengajuan_id' : 'klaim_id';
  const p = await q1(`SELECT * FROM ${tabel} WHERE id=?`, [id]);
  if (!p) gagal('Pengajuan tidak ditemukan', 404);
  const lamp = (await q(`SELECT path FROM ${tLamp} WHERE ${kolLamp}=?`, [id])).map((x) => String(x.path));
  let nTrx = 0, nMutasi = 0;
  await transaksi(async () => {
    const trx = await q(`SELECT id, mutasi_id FROM transaksi_kas WHERE ${kolTrx}=?`, [id]);
    for (const t of trx) {
      if (t.mutasi_id) {
        const r = await exec("UPDATE mutasi_bank SET status='baru', cocok_jenis=NULL, cocok_id=NULL, cocok_skor=NULL, cocok_oleh='' WHERE id=? AND cocok_jenis='transaksi' AND cocok_id=?", [t.mutasi_id, t.id]);
        nMutasi += Number((r as { affectedRows?: number }).affectedRows ?? 0);
      }
    }
    nTrx = trx.length;
    await exec(`DELETE FROM transaksi_kas WHERE ${kolTrx}=?`, [id]);
    await exec("DELETE FROM integrasi_outbox WHERE status<>'terkirim' AND kunci LIKE ?", [(jenis === 'dana' ? 'status:' : 'klaim:') + id + ':%']);
    await exec(`DELETE FROM ${tabel} WHERE id=?`, [id]);   // lampiran & riwayat ikut terhapus (ON DELETE CASCADE)
  });
  await buangBerkas(lamp);
  if (p.hris_id) await antrekan(jenis === 'dana' ? 'pengajuan.hapus' : 'klaim.hapus', `hapus:${jenis}:${id}`, { hris_id: p.hris_id, nomor: p.nomor });
  const { bank_rekening: _r, bank_atas_nama: _a, ...lama } = p as Baris;
  await logAksi(u, 'hapus_pengajuan', tabel, id, `${p.nomor} dihapus (${lamp.length} lampiran, ${nTrx} transaksi kas, ${nMutasi} mutasi dilepas)`, lama);
  return { pesan: `${p.nomor} dihapus${nTrx ? `, beserta ${nTrx} transaksi kas` : ''}${nMutasi ? ` (${nMutasi} mutasi bank dikembalikan ke "belum dicocokkan")` : ''}.` };
}

export const aksiBukti: KumpulanAksi = {
  async lap_bukti_zip(m) {
    const u = await need();
    const jenis = jenisSah(m), f = saring(jenis, m);
    const dari = jenis === 'dana' ? 'pengajuan_dana p JOIN pengajuan_lampiran l ON l.pengajuan_id=p.id' : 'klaim p JOIN klaim_lampiran l ON l.klaim_id=p.id';
    const siapa = jenis === 'dana' ? 'p.pengaju_nama' : jenis === 'refund' ? 'p.penerima_nama' : "COALESCE(NULLIF(p.sekolah,''), p.penerima_nama)";
    const l = await q(`SELECT p.nomor, DATE(COALESCE(p.diterima_at, p.created_at)) tgl, ${siapa} siapa, l.id, l.jenis, l.nama, l.path, l.ukuran
      FROM ${dari} ${f.where} ORDER BY COALESCE(p.diterima_at, p.created_at), p.id, l.id LIMIT 5000`, f.p);
    if (!l.length) gagal('Tidak ada bukti pada filter ini', 404);
    const total = l.reduce((a, x) => a + Number(x.ukuran || 0), 0);
    if (total > MAKS_ZIP) gagal(`Total bukti ${Math.round(total / 1048576)} MB, terlalu besar. Persempit filter tanggal (maks. ${MAKS_ZIP / 1048576} MB).`, 413);
    const TAG: Record<string, string> = { acc: 'ACC', nota: 'Nota-LPJ', bukti: 'Bukti', transfer: 'TF' };
    const dipakai = new Set<string>(), isi: { nama: string; isi: Buffer }[] = [];
    let hilang = 0, nTf = 0, nPengaju = 0;
    for (const x of l) {
      const b = await bacaBerkas(x.path);
      if (!b) { hilang++; continue; }
      const folder = x.jenis === 'transfer' ? 'Bukti TF' : 'Bukti Pengajuan';
      const ext = (/\.[A-Za-z0-9]{1,5}$/.exec(String(x.path))?.[0] ?? '').toLowerCase();
      const asal = aman(String(x.nama).replace(/\.[A-Za-z0-9]{1,5}$/, ''), 40);
      let nama = `${folder}/${String(x.tgl).slice(0, 10)}_${aman(x.nomor, 30)}_${aman(x.siapa, 40)}_${TAG[x.jenis] ?? x.jenis}${asal ? '_' + asal : ''}`;
      let akhir = nama + ext, k = 2;
      while (dipakai.has(akhir.toLowerCase())) akhir = `${nama} (${k++})${ext}`;
      dipakai.add(akhir.toLowerCase());
      isi.push({ nama: akhir, isi: b });
      if (x.jenis === 'transfer') nTf++; else nPengaju++;
    }
    if (!isi.length) gagal('Berkas bukti tidak ditemukan di penyimpanan', 404);
    if (hilang) isi.push({ nama: 'CATATAN.txt', isi: Buffer.from(`${hilang} lampiran tidak ditemukan di penyimpanan server dan tidak ikut di ZIP ini.\r\n`, 'utf8') });
    const zip = buatZip(isi);
    await logAksi(u, 'unduh_bukti_zip', 'laporan', null, `${NAMA[jenis]} · ${f.label} · ${nTf} TF, ${nPengaju} bukti pengajuan`);
    const nama = `Bukti ${NAMA[jenis]} ${f.label} ${sekarangSql().slice(0, 10)}.zip`;
    return new Response(new Uint8Array(zip), { headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${nama.replace(/[^A-Za-z0-9._-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nama)}`,
      'X-Jumlah-Tf': String(nTf), 'X-Jumlah-Pengajuan': String(nPengaju), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    } });
  },
  pd_hapus: (m) => hapus('dana', m),
  kl_hapus: (m) => hapus('klaim', m),
};
