/* Pengajuan Dana di FINS.
   Alur: (HRIS: karyawan isi, langsung ke Finance) → verifikasi Finance → [persetujuan Direktur bila total > batas]
         → pencairan: Finance wajib unggah bukti transfer → selesai (bukti tampil di HRIS)
         → [opsional: LPJ dari karyawan (HRIS) → tinjau LPJ → selesai].
   Setiap perubahan status menaikkan `versi` dan dikabarkan ke HRIS lewat kotak keluar integrasi. */
import { exec, q, q1, sisipkan, transaksi, type Baris } from '@/lib/db';
import { gagal, i, s } from '@/lib/http';
import { bisaKelola, logAksi, need, type User } from '@/lib/aturan';
import { bacaBerkas, dariDataUrl, namaBerkasAman, simpanBerkas, sidikBerkas } from '@/lib/berkas';
import { buangBerkas } from '@/lib/buangBerkas';
import { antrekan } from '@/lib/integrasi';
import { setgAngka } from '@/lib/pengaturan';
import { POLA_TGL, tglWIB } from '@/lib/waktu';
import { cocokkanOtomatis } from './mutasi';
import type { KumpulanAksi } from '../daftar';

export const STATUS = ['verifikasi', 'revisi', 'direktur', 'pencairan', 'lpj', 'lpj_review', 'selesai', 'ditolak', 'batal'] as const;
export type Status = typeof STATUS[number];
export const LABEL_STATUS: Record<Status, string> = {
  verifikasi: 'Menunggu verifikasi', revisi: 'Perlu revisi pengaju', direktur: 'Menunggu persetujuan Direktur', pencairan: 'Siap dicairkan',
  lpj: 'Menunggu LPJ', lpj_review: 'LPJ perlu ditinjau', selesai: 'Selesai', ditolak: 'Ditolak', batal: 'Dibatalkan pengaju',
};
const json = <T>(t: unknown, bawaan: T): T => { try { return t ? JSON.parse(String(t)) : bawaan; } catch { return bawaan; } };
const uang = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;

async function pdAda(id: number) {
  const p = await q1('SELECT * FROM pengajuan_dana WHERE id=?', [id]);
  if (!p) gagal('Pengajuan tidak ditemukan', 404);
  return p;
}
async function catat(id: number, aksi: string, dari: string, ke: string, catatan: string, oleh: string) {
  await sisipkan('pengajuan_riwayat', { pengajuan_id: id, aksi, dari, ke, catatan: catatan.slice(0, 1000), oleh_nama: oleh.slice(0, 160) });
}
/* nomor dokumen PD/2026/12/0001 (berurutan per bulan) */
async function nomorBaru(): Promise<string> {
  const awal = 'PD/' + tglWIB().slice(0, 7).replace('-', '/') + '/';
  const r = await q1("SELECT MAX(CAST(SUBSTRING_INDEX(nomor,'/',-1) AS UNSIGNED)) n FROM pengajuan_dana WHERE nomor LIKE ?", [awal + '%']);
  return awal + String(Number(r?.n ?? 0) + 1).padStart(4, '0');
}

/* kabarkan status terbaru ke HRIS (bukti transfer ikut dikirim bila baru dicairkan) */
async function kabariHris(id: number, sertakanTransfer = false) {
  const p = await pdAda(id);
  if (!p.hris_id) return;
  const transfer = sertakanTransfer ? await q("SELECT nama, path, mime FROM pengajuan_lampiran WHERE pengajuan_id=? AND jenis='transfer'", [id]) : [];
  const berkas = [];
  for (const t of transfer) { const b = await bacaBerkas(t.path); if (b) berkas.push({ nama: t.nama, mime: t.mime, data: b.toString('base64') }); }
  await antrekan('pengajuan.status', `status:${p.id}:${p.versi}`, {
    hris_id: p.hris_id, nomor: p.nomor, status: p.status, versi: p.versi, catatan: p.catatan_terakhir, perlu_lpj: !!p.perlu_lpj,
    cair_nominal: p.cair_nominal, cair_tanggal: p.cair_tanggal, lpj_total: p.lpj_total, transfer: berkas,
  });
}
/* ubah status + riwayat + kabari HRIS (dalam satu langkah) */
async function ubahStatus(p: Baris, ke: Status, catatan: string, oleh: string, aksi: string, tambahan: Baris = {}) {
  const k = Object.keys(tambahan);
  await exec(`UPDATE pengajuan_dana SET status=:__ke, versi=versi+1, catatan_terakhir=:__catatan${k.map((x) => `, ${x}=:${x}`).join('')} WHERE id=:__id`,
    { ...tambahan, __ke: ke, __catatan: catatan.slice(0, 1000), __id: p.id });
  await catat(p.id, aksi, p.status, ke, catatan, oleh);
}

function ringkas(p: Baris) {
  return { id: p.id, nomor: p.nomor, pengaju: p.pengaju_nama, nik: p.pengaju_nik, divisi: p.divisi, kebutuhan: p.nama_kebutuhan, total: uang(p.total),
    status: p.status as Status, statusLabel: LABEL_STATUS[p.status as Status], kategori: p.kategori_nama ?? '', perluDirektur: !!p.perlu_direktur,
    cairNominal: p.cair_nominal == null ? null : uang(p.cair_nominal), cairTanggal: p.cair_tanggal, lpjTotal: p.lpj_total == null ? null : uang(p.lpj_total),
    diterima: p.diterima_at ?? p.created_at, diubah: p.updated_at };
}

/* ======================= dipanggil integrasi (HRIS → FINS) ======================= */
type Lampiran = { nama: string; mime?: string; data: string };
async function simpanLampiran(pdId: number, jenis: 'bukti' | 'nota' | 'transfer', berkas: Lampiran[] | undefined) {
  const ada = new Set((await q('SELECT sidik FROM pengajuan_lampiran WHERE pengajuan_id=? AND jenis=?', [pdId, jenis])).map((x) => x.sidik));
  for (const b of (berkas ?? []).slice(0, 15)) {
    const buf = Buffer.from(String(b.data ?? ''), 'base64');
    if (!buf.length) continue;
    const sidik = sidikBerkas(buf);
    if (ada.has(sidik)) continue;
    const r = await simpanBerkas(buf, jenis);
    await sisipkan('pengajuan_lampiran', { pengajuan_id: pdId, jenis, nama: namaBerkasAman(String(b.nama ?? ''), jenis + '.' + r.path.split('.').pop()), path: r.path, mime: r.mime, ukuran: r.ukuran, sidik });
    ada.add(sidik);
  }
}

/* pengajuan baru / kiriman ulang setelah revisi */
export async function terimaPengajuan(d: Record<string, any>) {
  const hrisId = Number(d.hris_id);
  if (!hrisId) gagal('hris_id wajib');
  const rincian = (Array.isArray(d.rincian) ? d.rincian : []).slice(0, 100).map((x: Baris) => ({ item: String(x.item ?? '').slice(0, 200), qty: Number(x.qty) || 0,
    satuan: String(x.satuan ?? '').slice(0, 30), harga: uang(x.harga) }));
  const total = uang(rincian.reduce((a: number, x: { qty: number; harga: number }) => a + x.qty * x.harga, 0) || d.total);
  if (total <= 0) gagal('Total pengajuan harus lebih dari 0');
  const batas = await setgAngka('batas_direktur', 0);
  const data = {
    pengaju_hris_id: Number(d.pengaju?.id) || null, pengaju_nama: String(d.pengaju?.nama ?? '').slice(0, 120) || '-', pengaju_nik: String(d.pengaju?.nik ?? '').slice(0, 50),
    pengaju_jabatan: String(d.pengaju?.jabatan ?? '').slice(0, 120), divisi: String(d.divisi ?? '').slice(0, 120), nama_kebutuhan: String(d.nama_kebutuhan ?? '').slice(0, 200) || '-',
    keterangan: String(d.keterangan ?? '').slice(0, 5000), rincian: JSON.stringify(rincian), total, link_rincian: String(d.link_rincian ?? '').slice(0, 500),
    bank_nama: String(d.bank_nama ?? '').slice(0, 60), bank_rekening: String(d.bank_rekening ?? '').slice(0, 40), bank_atas_nama: String(d.bank_atas_nama ?? '').slice(0, 120),
    atasan_nama: String(d.atasan?.nama ?? '').slice(0, 160), atasan_at: d.atasan?.waktu || null, atasan_catatan: String(d.atasan?.catatan ?? '').slice(0, 500),
    perlu_direktur: batas > 0 && total > batas ? 1 : 0,
  };
  const dibuang: string[] = [];
  const hasil = await transaksi(async () => {
    const lama = await q1('SELECT * FROM pengajuan_dana WHERE hris_id=? FOR UPDATE', [hrisId]);
    let id: number;
    if (!lama) {
      id = await sisipkan('pengajuan_dana', { ...data, hris_id: hrisId, nomor: await nomorBaru(), status: 'verifikasi', diterima_at: new Date() });
      await catat(id, 'masuk', '', 'verifikasi', `Diajukan ${data.pengaju_nama}${data.atasan_nama ? `, disetujui atasan ${data.atasan_nama}` : ''}.`, 'HRIS');
    } else {
      if (!['revisi', 'verifikasi'].includes(lama.status)) return { id: lama.id, nomor: lama.nomor, abaikan: true };   // kiriman ganda / terlambat
      id = lama.id;
      await exec(`UPDATE pengajuan_dana SET ${Object.keys(data).map((k) => `${k}=:${k}`).join(',')}, status='verifikasi', versi=versi+1, catatan_terakhir='' WHERE id=:__id`, { ...data, __id: id });
      if (lama.status === 'revisi') await catat(id, 'kirim_ulang', 'revisi', 'verifikasi', 'Pengaju mengirim ulang setelah revisi.', data.pengaju_nama);
    }
    await simpanLampiran(id, 'bukti', d.lampiran);
    // kiriman ulang: bukti yang dihapus pengaju di HRIS ikut dibuang di FINS (HRIS selalu mengirim daftar lengkap)
    const kiriman = new Set((Array.isArray(d.lampiran) ? d.lampiran : []).slice(0, 15).map((b: Lampiran) => Buffer.from(String(b.data ?? ''), 'base64')).filter((x: Buffer) => x.length).map(sidikBerkas));
    if (lama && kiriman.size) {
      const usang = (await q("SELECT id, sidik, path FROM pengajuan_lampiran WHERE pengajuan_id=? AND jenis='bukti'", [id])).filter((x) => !kiriman.has(String(x.sidik)));
      if (usang.length) {
        await exec(`DELETE FROM pengajuan_lampiran WHERE id IN (${usang.map(() => '?').join(',')})`, usang.map((x) => x.id));
        dibuang.push(...usang.map((x) => String(x.path)));
      }
    }
    const p = await pdAda(id);
    await kabariHris(id);
    return { id, nomor: p.nomor };
  });
  if (dibuang.length) await buangBerkas(dibuang);
  return hasil;
}

/* LPJ dari pengaju */
export async function terimaLpj(d: Record<string, any>) {
  const p = await q1('SELECT * FROM pengajuan_dana WHERE hris_id=?', [Number(d.hris_id)]);
  if (!p) gagal('Pengajuan tidak ditemukan', 404);
  if (p.status !== 'lpj') return { abaikan: true };
  const item = (Array.isArray(d.item) ? d.item : []).slice(0, 100).map((x: Baris) => ({ item: String(x.item ?? '').slice(0, 200), nominal: uang(x.nominal) }));
  const total = uang(item.reduce((a: number, x: { nominal: number }) => a + x.nominal, 0));
  await simpanLampiran(p.id, 'nota', d.nota);
  await ubahStatus(p, 'lpj_review', '', p.pengaju_nama, 'lpj_masuk', { lpj: JSON.stringify({ item, catatan: String(d.catatan ?? '').slice(0, 2000) }), lpj_total: total, lpj_at: new Date() });
  await kabariHris(p.id);
  return { ok: true };
}

export async function batalDariHris(d: Record<string, any>) {
  const p = await q1('SELECT * FROM pengajuan_dana WHERE hris_id=?', [Number(d.hris_id)]);
  if (!p) return { abaikan: true };
  if (!['verifikasi', 'revisi', 'direktur', 'pencairan'].includes(p.status)) gagal('Pengajuan sudah diproses Finance sehingga tidak bisa dibatalkan');
  await ubahStatus(p, 'batal', String(d.alasan ?? '').slice(0, 500), p.pengaju_nama, 'batal');
  await kabariHris(p.id);
  return { ok: true };
}

/* ======================= aksi pengguna FINS ======================= */
export const aksiPengajuan: KumpulanAksi = {
  /* daftar: filter status / divisi / tanggal (per hari atau per bulan) / pencarian, 30 baris per halaman */
  async pd_daftar(m) {
    await need();
    const PER = 30;
    const w: string[] = [], p: unknown[] = [];
    const st = s(m, 'status');
    if (st === 'aktif') w.push("p.status NOT IN ('selesai','ditolak','batal')");
    else if ((STATUS as readonly string[]).includes(st)) { w.push('p.status=?'); p.push(st); }
    if (s(m, 'divisi')) { w.push('p.divisi=?'); p.push(s(m, 'divisi')); }
    const tanggal = s(m, 'tanggal'), bulan = s(m, 'bulan');
    // rentang (bukan fungsi pada kolom) agar indeks tanggal tetap terpakai
    if (POLA_TGL.test(tanggal)) { w.push('p.diterima_at >= ? AND p.diterima_at < DATE_ADD(?, INTERVAL 1 DAY)'); p.push(tanggal, tanggal); }
    else if (/^\d{4}-\d{2}$/.test(bulan)) { w.push('p.diterima_at >= ? AND p.diterima_at < DATE_ADD(?, INTERVAL 1 MONTH)'); p.push(bulan + '-01', bulan + '-01'); }
    const cari = s(m, 'cari').slice(0, 100);
    if (cari) { const k = '%' + cari.replace(/[\\%_]/g, '\\$&') + '%'; w.push('(p.nomor LIKE ? OR p.pengaju_nama LIKE ? OR p.pengaju_nik LIKE ? OR p.nama_kebutuhan LIKE ? OR p.keterangan LIKE ? OR p.divisi LIKE ?)'); p.push(k, k, k, k, k, k); }
    const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
    const rangkum = await q1(`SELECT COUNT(*) n, COALESCE(SUM(p.total),0) t FROM pengajuan_dana p ${where}`, p);
    const jumlah = Number(rangkum?.n ?? 0), totalNominal = uang(rangkum?.t);
    const halamanAkhir = Math.max(1, Math.ceil(jumlah / PER));
    const halaman = Math.min(Math.max(1, i(m, 'halaman', 1)), halamanAkhir);
    // "Menunggu": yang paling butuh tindakan di atas, lalu yang terlama menunggu; status lain: terbaru dulu
    const urut = st === 'aktif' ? "FIELD(p.status,'verifikasi','direktur','pencairan','lpj_review','revisi','lpj'), p.diterima_at ASC, p.id ASC" : 'p.diterima_at DESC, p.id DESC';
    const l = await q(`SELECT p.*, k.nama kategori_nama FROM pengajuan_dana p LEFT JOIN kategori_biaya k ON k.id=p.kategori_id
      ${where} ORDER BY ${urut} LIMIT ${PER} OFFSET ${(halaman - 1) * PER}`, p);
    const hitung = Object.fromEntries((await q('SELECT status, COUNT(*) n, SUM(total) t FROM pengajuan_dana GROUP BY status')).map((x) => [x.status, { n: Number(x.n), total: uang(x.t) }]));
    const divisi = (await q("SELECT DISTINCT divisi FROM pengajuan_dana WHERE divisi<>'' ORDER BY divisi")).map((x) => x.divisi);
    return { item: l.map(ringkas), jumlah, totalNominal, halaman, halamanAkhir, perHalaman: PER, hitung, divisi, label: LABEL_STATUS };
  },

  async pd_detail(m) {
    const u = await need();
    const p = await q1('SELECT p.*, k.nama kategori_nama, r.nama rekening_nama FROM pengajuan_dana p LEFT JOIN kategori_biaya k ON k.id=p.kategori_id LEFT JOIN rekening r ON r.id=p.rekening_id WHERE p.id=?', [i(m, 'id')]);
    if (!p) gagal('Pengajuan tidak ditemukan', 404);
    const lampiran = await q('SELECT id, jenis, nama, mime, ukuran, created_at FROM pengajuan_lampiran WHERE pengajuan_id=? ORDER BY id', [p.id]);
    const riwayat = await q('SELECT * FROM pengajuan_riwayat WHERE pengajuan_id=? ORDER BY id DESC', [p.id]);
    const trx = await q('SELECT t.*, r.nama rekening_nama FROM transaksi_kas t JOIN rekening r ON r.id=t.rekening_id WHERE t.pengajuan_id=? AND t.batal=0 ORDER BY t.id', [p.id]);
    const batas = await setgAngka('batas_direktur', 0);
    const peran = u.peran, kelola = bisaKelola(u);
    return {
      ...ringkas(p), jabatan: p.pengaju_jabatan, keterangan: p.keterangan ?? '', rincian: json(p.rincian, []), linkRincian: p.link_rincian,
      bank: { nama: p.bank_nama, rekening: p.bank_rekening, atasNama: p.bank_atas_nama }, atasan: { nama: p.atasan_nama, waktu: p.atasan_at, catatan: p.atasan_catatan },
      kategoriId: p.kategori_id, verifikasi: { nama: p.verifikasi_nama, waktu: p.verifikasi_at }, direktur: { nama: p.direktur_nama, waktu: p.direktur_at },
      perluLpj: !!p.perlu_lpj, rekening: p.rekening_nama, cairNama: p.cair_nama, lpj: json(p.lpj, null), catatan: p.catatan_terakhir, batasDirektur: batas,
      lampiran: lampiran.map((x) => ({ ...x, url: '/api/pd_lampiran?id=' + x.id })),
      riwayat: riwayat.map((r) => ({ id: r.id, aksi: r.aksi, dari: r.dari, ke: r.ke, catatan: r.catatan, oleh: r.oleh_nama, waktu: r.created_at })),
      transaksi: trx.map((t) => ({ id: t.id, rekening: t.rekening_nama, tanggal: t.tanggal, arah: t.arah, nominal: uang(t.nominal), keterangan: t.keterangan, mutasiId: t.mutasi_id })),
      boleh: {
        verifikasi: kelola && p.status === 'verifikasi',
        direktur: (peran === 'direktur' || peran === 'superadmin') && p.status === 'direktur',
        cairkan: kelola && p.status === 'pencairan',
        lpj: kelola && p.status === 'lpj_review',
        kategori: kelola && !['selesai', 'ditolak', 'batal'].includes(p.status),
      },
    };
  },

  /* lampiran dibuka di browser (GET) */
  async pd_lampiran(m) {
    await need();
    const l = await q1('SELECT * FROM pengajuan_lampiran WHERE id=?', [i(m, 'id')]);
    if (!l) gagal('Lampiran tidak ditemukan', 404);
    const isi = await bacaBerkas(l.path);
    if (!isi) gagal('Berkas tidak ditemukan', 404);
    const tampil = /^image\/|pdf$/.test(l.mime) && m.unduh === undefined;
    return new Response(new Uint8Array(isi), { headers: {
      'Content-Type': l.mime || 'application/octet-stream',
      'Content-Disposition': `${tampil ? 'inline' : 'attachment'}; filename="${String(l.nama).replace(/[^A-Za-z0-9._-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(l.nama)}`,
      'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'", 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=300',
    } });
  },

  async pd_kategori(m) {
    const u = await need(['finance']);
    const p = await pdAda(i(m, 'id'));
    const k = i(m, 'kategoriId') || null;
    if (k && !(await q1('SELECT id FROM kategori_biaya WHERE id=?', [k]))) gagal('Kategori tidak ditemukan');
    await exec('UPDATE pengajuan_dana SET kategori_id=? WHERE id=?', [k, p.id]);
    await logAksi(u, 'kategori_pengajuan', 'pengajuan', p.id, p.nomor);
    return { pesan: 'Kategori disimpan' };
  },

  /* verifikasi Finance: setuju / revisi / tolak */
  async pd_verifikasi(m) {
    const u = await need(['finance']);
    const p = await pdAda(i(m, 'id'));
    if (p.status !== 'verifikasi') gagal('Pengajuan ini tidak sedang menunggu verifikasi');
    const keputusan = s(m, 'keputusan'), catatan = s(m, 'catatan').slice(0, 1000);
    if (keputusan !== 'setuju' && !catatan) gagal('Tulis alasan / catatan untuk pengaju');
    const batas = await setgAngka('batas_direktur', 0), perluDir = batas > 0 && Number(p.total) > batas;
    const ke: Status = keputusan === 'setuju' ? (perluDir ? 'direktur' : 'pencairan') : keputusan === 'revisi' ? 'revisi' : keputusan === 'tolak' ? 'ditolak' : gagal('Keputusan tidak sah');
    await ubahStatus(p, ke, catatan, u.nama, 'verifikasi_' + keputusan, keputusan === 'setuju' ? { verifikasi_nama: u.nama, verifikasi_at: new Date(), perlu_direktur: perluDir ? 1 : 0 } : {});
    await logAksi(u, 'verifikasi_' + keputusan, 'pengajuan', p.id, `${p.nomor} ${catatan}`.trim());
    await kabariHris(p.id);
    return { pesan: keputusan === 'setuju' ? (perluDir ? 'Diverifikasi. Menunggu persetujuan Direktur.' : 'Diverifikasi. Siap dicairkan.') : keputusan === 'revisi' ? 'Dikembalikan ke pengaju untuk revisi' : 'Pengajuan ditolak' };
  },

  async pd_direktur(m) {
    const u = await need(['direktur']);
    const p = await pdAda(i(m, 'id'));
    if (p.status !== 'direktur') gagal('Pengajuan ini tidak sedang menunggu persetujuan Direktur');
    const keputusan = s(m, 'keputusan'), catatan = s(m, 'catatan').slice(0, 1000);
    if (keputusan !== 'setuju' && !catatan) gagal('Tulis alasan / catatan');
    const ke: Status = keputusan === 'setuju' ? 'pencairan' : keputusan === 'revisi' ? 'revisi' : keputusan === 'tolak' ? 'ditolak' : gagal('Keputusan tidak sah');
    await ubahStatus(p, ke, catatan, u.nama, 'direktur_' + keputusan, keputusan === 'setuju' ? { direktur_nama: u.nama, direktur_at: new Date() } : {});
    await logAksi(u, 'direktur_' + keputusan, 'pengajuan', p.id, `${p.nomor} ${catatan}`.trim());
    await kabariHris(p.id);
    return { pesan: keputusan === 'setuju' ? 'Disetujui. Siap dicairkan.' : keputusan === 'revisi' ? 'Dikembalikan ke pengaju' : 'Pengajuan ditolak' };
  },

  /* pencairan: transaksi kas keluar + bukti transfer; dicocokkan otomatis dengan mutasi bank */
  async pd_cairkan(m) {
    const u = await need(['finance']);
    const p = await pdAda(i(m, 'id'));
    if (p.status !== 'pencairan') gagal('Pengajuan ini belum siap dicairkan');
    const rek = await q1('SELECT * FROM rekening WHERE id=? AND aktif=1', [i(m, 'rekeningId')]);
    if (!rek) gagal('Pilih rekening sumber dana');
    const tgl = s(m, 'tanggal') || tglWIB();
    if (!POLA_TGL.test(tgl) || tgl > tglWIB()) gagal('Tanggal pencairan tidak sah');
    const nominal = uang(m.nominal);
    if (nominal <= 0) gagal('Nominal pencairan harus lebih dari 0');
    if (nominal > Number(p.total) * 1.5) gagal('Nominal pencairan jauh melebihi total pengajuan. Periksa kembali.');
    const catatan = s(m, 'catatan').slice(0, 1000), perluLpj = m.perluLpj === true || m.perluLpj === 1 ? 1 : 0;
    const bukti = Array.isArray(m.bukti) ? m.bukti as { nama?: string; data: string }[] : [];
    if (!bukti.length) gagal('Unggah bukti transfer terlebih dahulu');
    await transaksi(async () => {
      for (const b of bukti.slice(0, 5)) {
        const r = await simpanBerkas(dariDataUrl(b.data), 'transfer');
        await sisipkan('pengajuan_lampiran', { pengajuan_id: p.id, jenis: 'transfer', nama: namaBerkasAman(String(b.nama ?? ''), 'bukti-transfer.' + r.path.split('.').pop()), path: r.path, mime: r.mime, ukuran: r.ukuran, sidik: r.sidik });
      }
      await sisipkan('transaksi_kas', { rekening_id: rek.id, tanggal: tgl, arah: 'keluar', nominal, keterangan: `Pencairan ${p.nomor} · ${p.nama_kebutuhan} (${p.pengaju_nama})`.slice(0, 500),
        kategori_id: p.kategori_id, sumber: 'pencairan', pengajuan_id: p.id, dibuat_nama: u.nama });
      await ubahStatus(p, perluLpj ? 'lpj' : 'selesai', catatan, u.nama, 'cair', { rekening_id: rek.id, cair_nominal: nominal, cair_tanggal: tgl, cair_nama: u.nama, perlu_lpj: perluLpj,
        ...(perluLpj ? {} : { selesai_at: new Date() }) });
    });
    await logAksi(u, 'cairkan', 'pengajuan', p.id, `${p.nomor} Rp${nominal} dari ${rek.nama}`);
    await kabariHris(p.id, true);
    await cocokkanOtomatis(rek.id).catch(() => {});
    return { pesan: perluLpj ? 'Dana dicairkan. Menunggu LPJ dari pengaju.' : 'Bukti transfer tersimpan. Pengajuan selesai.' };
  },

  /* tinjau LPJ: terima (opsional catat pengembalian sisa dana) / minta revisi */
  async pd_lpj_putus(m) {
    const u = await need(['finance']);
    const p = await pdAda(i(m, 'id'));
    if (p.status !== 'lpj_review') gagal('Tidak ada LPJ yang perlu ditinjau');
    const keputusan = s(m, 'keputusan'), catatan = s(m, 'catatan').slice(0, 1000);
    if (keputusan === 'revisi') {
      if (!catatan) gagal('Tulis apa yang perlu diperbaiki pada LPJ');
      await ubahStatus(p, 'lpj', catatan, u.nama, 'lpj_revisi');
    } else if (keputusan === 'terima') {
      const kembali = uang(m.pengembalian);
      await transaksi(async () => {
        if (kembali > 0) {
          const rek = await q1('SELECT * FROM rekening WHERE id=? AND aktif=1', [i(m, 'rekeningId') || p.rekening_id]);
          if (!rek) gagal('Pilih rekening penerima pengembalian sisa dana');
          const tgl = s(m, 'tanggal') || tglWIB();
          if (!POLA_TGL.test(tgl)) gagal('Tanggal pengembalian tidak sah');
          const kat = await q1("SELECT id FROM kategori_biaya WHERE nama='Pengembalian dana'");
          await sisipkan('transaksi_kas', { rekening_id: rek.id, tanggal: tgl, arah: 'masuk', nominal: kembali, keterangan: `Pengembalian sisa dana ${p.nomor} (${p.pengaju_nama})`.slice(0, 500),
            kategori_id: kat?.id ?? null, sumber: 'lpj', pengajuan_id: p.id, dibuat_nama: u.nama });
        }
        await ubahStatus(p, 'selesai', catatan, u.nama, 'lpj_terima', { selesai_at: new Date() });
      });
    } else gagal('Keputusan tidak sah');
    await logAksi(u, 'lpj_' + keputusan, 'pengajuan', p.id, `${p.nomor} ${catatan}`.trim());
    await kabariHris(p.id);
    return { pesan: keputusan === 'terima' ? 'LPJ diterima. Pengajuan selesai.' : 'LPJ dikembalikan ke pengaju untuk diperbaiki' };
  },
};
