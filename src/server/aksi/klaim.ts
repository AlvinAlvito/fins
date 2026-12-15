/* Pengajuan Refund & Cashback di FINS (dari HRIS) — konsep sama dengan Pengajuan Dana.
   Alur: verifikasi Finance → [persetujuan Direktur bila nominal > batas] → transfer / serah tunai (bukti WAJIB, transaksi kas keluar) → selesai.
   Setiap perubahan status menaikkan `versi` dan dikabarkan ke HRIS lewat kotak keluar integrasi (bukti ikut dikirim saat selesai). */
import { exec, q, q1, sisipkan, transaksi, type Baris } from '@/lib/db';
import { gagal, i, s } from '@/lib/http';
import { bisaKelola, logAksi, need } from '@/lib/aturan';
import { bacaBerkas, dariDataUrl, namaBerkasAman, simpanBerkas, sidikBerkas } from '@/lib/berkas';
import { buangBerkas } from '@/lib/buangBerkas';
import { antrekan } from '@/lib/integrasi';
import { setgAngka } from '@/lib/pengaturan';
import { POLA_TGL, tglWIB } from '@/lib/waktu';
import { cocokkanOtomatis } from './mutasi';
import type { KumpulanAksi } from '../daftar';

export type Jenis = 'refund' | 'cashback';
export const STATUS_KLAIM = ['verifikasi', 'revisi', 'direktur', 'pencairan', 'selesai', 'ditolak', 'batal'] as const;
export const LABEL_KLAIM: Record<string, string> = {
  verifikasi: 'Menunggu verifikasi', revisi: 'Perlu revisi pengaju', direktur: 'Menunggu persetujuan Direktur', pencairan: 'Siap transfer',
  selesai: 'Selesai', ditolak: 'Ditolak', batal: 'Dibatalkan pengaju',
};
const NAMA: Record<Jenis, string> = { refund: 'Refund', cashback: 'Cashback' };
const AWALAN: Record<Jenis, string> = { refund: 'RF', cashback: 'CB' };
const KATEGORI: Record<Jenis, string> = { refund: 'Refund peserta', cashback: 'Cashback sekolah' };
const uang = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;
const jenisSah = (m: Record<string, unknown>): Jenis => (s(m, 'jenis') === 'refund' ? 'refund' : s(m, 'jenis') === 'cashback' ? 'cashback' : gagal('Jenis tidak sah'));

async function klAda(id: number) {
  const p = await q1('SELECT * FROM klaim WHERE id=?', [id]);
  if (!p) gagal('Pengajuan tidak ditemukan', 404);
  return p;
}
async function catat(id: number, aksi: string, dari: string, ke: string, catatan: string, oleh: string) {
  await sisipkan('klaim_riwayat', { klaim_id: id, aksi, dari, ke, catatan: catatan.slice(0, 1000), oleh_nama: oleh.slice(0, 160) });
}
/* nomor RF/2026/12/0001 · CB/2026/12/0001 (berurutan per bulan per jenis) */
async function nomorBaru(jenis: Jenis): Promise<string> {
  const awal = AWALAN[jenis] + '/' + tglWIB().slice(0, 7).replace('-', '/') + '/';
  const r = await q1("SELECT MAX(CAST(SUBSTRING_INDEX(nomor,'/',-1) AS UNSIGNED)) n FROM klaim WHERE nomor LIKE ?", [awal + '%']);
  return awal + String(Number(r?.n ?? 0) + 1).padStart(4, '0');
}
async function kabariHris(id: number, sertakanBukti = false) {
  const p = await klAda(id);
  const berkas = [];
  if (sertakanBukti) for (const t of await q("SELECT nama, path, mime FROM klaim_lampiran WHERE klaim_id=? AND jenis='transfer'", [id])) {
    const b = await bacaBerkas(t.path); if (b) berkas.push({ nama: t.nama, mime: t.mime, data: b.toString('base64') });
  }
  await antrekan('klaim.status', `klaim:${p.id}:${p.versi}`, { hris_id: p.hris_id, nomor: p.nomor, status: p.status, versi: p.versi, catatan: p.catatan_terakhir,
    cair_nominal: p.cair_nominal, cair_tanggal: p.cair_tanggal, transfer: berkas });
}
async function ubahStatus(p: Baris, ke: string, catatan: string, oleh: string, aksi: string, tambahan: Baris = {}) {
  const k = Object.keys(tambahan);
  await exec(`UPDATE klaim SET status=:__ke, versi=versi+1, catatan_terakhir=:__catatan${k.map((x) => `, ${x}=:${x}`).join('')} WHERE id=:__id`,
    { ...tambahan, __ke: ke, __catatan: catatan.slice(0, 1000), __id: p.id });
  await catat(p.id, aksi, p.status, ke, catatan, oleh);
}
function ringkas(p: Baris) {
  return { id: p.id, jenis: p.jenis, nomor: p.nomor, pengaju: p.pengaju_nama, divisi: p.divisi, penerima: p.penerima_nama, kompetisi: p.kompetisi, sekolah: p.sekolah,
    nominal: uang(p.nominal), metode: p.metode, status: p.status, statusLabel: LABEL_KLAIM[p.status], perluDirektur: !!p.perlu_direktur,
    cairNominal: p.cair_nominal == null ? null : uang(p.cair_nominal), cairTanggal: p.cair_tanggal, diterima: p.diterima_at ?? p.created_at };
}

/* ======================= dipanggil integrasi (HRIS → FINS) ======================= */
export async function terimaKlaim(d: Record<string, any>) {
  const hrisId = Number(d.hris_id), jenis: Jenis = d.jenis === 'cashback' ? 'cashback' : d.jenis === 'refund' ? 'refund' : gagal('Jenis tidak sah');
  if (!hrisId) gagal('hris_id wajib');
  const nominal = uang(d.nominal);
  if (nominal <= 0) gagal('Nominal harus lebih dari 0');
  const batas = await setgAngka('batas_direktur', 0);
  const data = {
    jenis, pengaju_hris_id: Number(d.pengaju?.id) || null, pengaju_nama: String(d.pengaju?.nama ?? '').slice(0, 120) || '-', pengaju_nik: String(d.pengaju?.nik ?? '').slice(0, 50),
    pengaju_jabatan: String(d.pengaju?.jabatan ?? '').slice(0, 120), divisi: String(d.divisi ?? '').slice(0, 120), penerima_nama: String(d.penerima_nama ?? '').slice(0, 160) || '-',
    penerima_hp: String(d.penerima_hp ?? '').slice(0, 30), kompetisi: String(d.kompetisi ?? '').slice(0, 160), alasan: String(d.alasan ?? '').slice(0, 5000),
    sekolah: String(d.sekolah ?? '').slice(0, 200), provinsi: String(d.provinsi ?? '').slice(0, 80), kota: String(d.kota ?? '').slice(0, 120),
    jumlah_peserta: Number(d.jumlah_peserta) || null, potongan: d.potongan == null ? null : uang(d.potongan), metode: d.metode === 'tunai' ? 'tunai' : 'transfer', nominal,
    bank_nama: String(d.bank_nama ?? '').slice(0, 60), bank_rekening: String(d.bank_rekening ?? '').slice(0, 40), bank_atas_nama: String(d.bank_atas_nama ?? '').slice(0, 160),
    perlu_direktur: batas > 0 && nominal > batas ? 1 : 0,
  };
  const dibuang: string[] = [];
  const hasil = await transaksi(async () => {
    const lama = await q1('SELECT * FROM klaim WHERE hris_id=? FOR UPDATE', [hrisId]);
    let id: number;
    if (!lama) {
      const kat = await q1('SELECT id FROM kategori_biaya WHERE nama=?', [KATEGORI[jenis]]);
      id = await sisipkan('klaim', { ...data, hris_id: hrisId, nomor: await nomorBaru(jenis), status: 'verifikasi', kategori_id: kat?.id ?? null, diterima_at: new Date() });
      await catat(id, 'masuk', '', 'verifikasi', `Diajukan ${data.pengaju_nama}.`, 'HRIS');
    } else {
      if (!['revisi', 'verifikasi'].includes(lama.status)) return { id: lama.id, nomor: lama.nomor, abaikan: true };
      id = lama.id;
      await exec(`UPDATE klaim SET ${Object.keys(data).map((k) => `${k}=:${k}`).join(',')}, status='verifikasi', versi=versi+1, catatan_terakhir='' WHERE id=:__id`, { ...data, __id: id });
      if (lama.status === 'revisi') await catat(id, 'kirim_ulang', 'revisi', 'verifikasi', 'Pengaju mengirim ulang setelah revisi.', data.pengaju_nama);
    }
    // duplikat dicek per jenis lampiran (berkas yang sama boleh dipakai sebagai surat ACC dan bukti)
    const ada = new Set((await q("SELECT jenis, sidik FROM klaim_lampiran WHERE klaim_id=? AND jenis IN ('acc','bukti')", [id])).map((x) => x.jenis + '|' + x.sidik));
    const kiriman = new Set<string>();
    for (const b of (Array.isArray(d.lampiran) ? d.lampiran : []).slice(0, 15)) {
      const buf = Buffer.from(String(b.data ?? ''), 'base64');
      if (!buf.length) continue;
      const sidik = sidikBerkas(buf), jl = b.jenis === 'acc' ? 'acc' : 'bukti';
      kiriman.add(jl + '|' + sidik);
      if (ada.has(jl + '|' + sidik)) continue;
      const r = await simpanBerkas(buf, jl);
      await sisipkan('klaim_lampiran', { klaim_id: id, jenis: jl, nama: namaBerkasAman(String(b.nama ?? ''), jl + '.' + r.path.split('.').pop()), path: r.path, mime: r.mime, ukuran: r.ukuran, sidik });
      ada.add(jl + '|' + sidik);
    }
    // kiriman ulang: lampiran yang dihapus pengaju di HRIS ikut dibuang di FINS (HRIS selalu mengirim daftar lengkap)
    if (lama && kiriman.size) {
      const usang = (await q("SELECT id, jenis, sidik, path FROM klaim_lampiran WHERE klaim_id=? AND jenis IN ('acc','bukti')", [id])).filter((x) => !kiriman.has(x.jenis + '|' + x.sidik));
      if (usang.length) {
        await exec(`DELETE FROM klaim_lampiran WHERE id IN (${usang.map(() => '?').join(',')})`, usang.map((x) => x.id));
        dibuang.push(...usang.map((x) => String(x.path)));
      }
    }
    const p = await klAda(id);
    await kabariHris(id);
    return { id, nomor: p.nomor };
  });
  if (dibuang.length) await buangBerkas(dibuang);
  return hasil;
}
export async function batalKlaimDariHris(d: Record<string, any>) {
  const p = await q1('SELECT * FROM klaim WHERE hris_id=?', [Number(d.hris_id)]);
  if (!p) return { abaikan: true };
  if (!['verifikasi', 'revisi', 'direktur', 'pencairan'].includes(p.status)) gagal('Pengajuan sudah diproses Finance sehingga tidak bisa dibatalkan');
  await ubahStatus(p, 'batal', String(d.alasan ?? '').slice(0, 500), p.pengaju_nama, 'batal');
  await kabariHris(p.id);
  return { ok: true };
}

/* ======================= aksi pengguna FINS ======================= */
export const aksiKlaim: KumpulanAksi = {
  /* daftar: status / divisi / kompetisi / tanggal (per hari / bulan) / pencarian, 30 per halaman */
  async kl_daftar(m) {
    await need();
    const jenis = jenisSah(m), PER = 30;
    const w: string[] = ['p.jenis=?'], p: unknown[] = [jenis];
    const st = s(m, 'status');
    if (st === 'aktif') w.push("p.status NOT IN ('selesai','ditolak','batal')");
    else if ((STATUS_KLAIM as readonly string[]).includes(st)) { w.push('p.status=?'); p.push(st); }
    if (s(m, 'divisi')) { w.push('p.divisi=?'); p.push(s(m, 'divisi')); }
    if (s(m, 'kompetisi')) { w.push('p.kompetisi=?'); p.push(s(m, 'kompetisi')); }
    const tanggal = s(m, 'tanggal'), bulan = s(m, 'bulan');
    if (POLA_TGL.test(tanggal)) { w.push('p.diterima_at >= ? AND p.diterima_at < DATE_ADD(?, INTERVAL 1 DAY)'); p.push(tanggal, tanggal); }
    else if (/^\d{4}-\d{2}$/.test(bulan)) { w.push('p.diterima_at >= ? AND p.diterima_at < DATE_ADD(?, INTERVAL 1 MONTH)'); p.push(bulan + '-01', bulan + '-01'); }
    const cari = s(m, 'cari').slice(0, 100);
    if (cari) { const k = '%' + cari.replace(/[\\%_]/g, '\\$&') + '%'; w.push('(p.nomor LIKE ? OR p.pengaju_nama LIKE ? OR p.penerima_nama LIKE ? OR p.kompetisi LIKE ? OR p.sekolah LIKE ? OR p.kota LIKE ? OR p.penerima_hp LIKE ?)'); p.push(k, k, k, k, k, k, k); }
    const where = 'WHERE ' + w.join(' AND ');
    const rk = await q1(`SELECT COUNT(*) n, COALESCE(SUM(p.nominal),0) t FROM klaim p ${where}`, p);
    const jumlah = Number(rk?.n ?? 0), halamanAkhir = Math.max(1, Math.ceil(jumlah / PER)), halaman = Math.min(Math.max(1, i(m, 'halaman', 1)), halamanAkhir);
    const urut = st === 'aktif' ? "FIELD(p.status,'verifikasi','direktur','pencairan','revisi'), p.diterima_at ASC, p.id ASC" : 'p.diterima_at DESC, p.id DESC';
    const l = await q(`SELECT p.* FROM klaim p ${where} ORDER BY ${urut} LIMIT ${PER} OFFSET ${(halaman - 1) * PER}`, p);
    const hitung = Object.fromEntries((await q('SELECT status, COUNT(*) n, SUM(nominal) t FROM klaim WHERE jenis=? GROUP BY status', [jenis])).map((x) => [x.status, { n: Number(x.n), total: uang(x.t) }]));
    const divisi = (await q("SELECT DISTINCT divisi FROM klaim WHERE jenis=? AND divisi<>'' ORDER BY divisi", [jenis])).map((x) => x.divisi);
    const kompetisi = (await q("SELECT DISTINCT kompetisi FROM klaim WHERE jenis=? AND kompetisi<>'' ORDER BY kompetisi", [jenis])).map((x) => x.kompetisi);
    return { item: l.map(ringkas), jumlah, totalNominal: uang(rk?.t), halaman, halamanAkhir, perHalaman: PER, hitung, divisi, kompetisi, label: LABEL_KLAIM };
  },

  async kl_detail(m) {
    const u = await need();
    const p = await q1('SELECT p.*, k.nama kategori_nama, r.nama rekening_nama FROM klaim p LEFT JOIN kategori_biaya k ON k.id=p.kategori_id LEFT JOIN rekening r ON r.id=p.rekening_id WHERE p.id=?', [i(m, 'id')]);
    if (!p) gagal('Pengajuan tidak ditemukan', 404);
    const lampiran = await q('SELECT id, jenis, nama, mime, ukuran, created_at FROM klaim_lampiran WHERE klaim_id=? ORDER BY id', [p.id]);
    const riwayat = await q('SELECT * FROM klaim_riwayat WHERE klaim_id=? ORDER BY id DESC', [p.id]);
    const trx = await q('SELECT t.*, r.nama rekening_nama FROM transaksi_kas t JOIN rekening r ON r.id=t.rekening_id WHERE t.klaim_id=? AND t.batal=0 ORDER BY t.id', [p.id]);
    const batas = await setgAngka('batas_direktur', 0), kelola = bisaKelola(u);
    return {
      ...ringkas(p), pengajuJabatan: p.pengaju_jabatan, nik: p.pengaju_nik, penerimaHp: p.penerima_hp, alasan: p.alasan ?? '', provinsi: p.provinsi, kota: p.kota,
      jumlahPeserta: p.jumlah_peserta, potongan: p.potongan == null ? null : uang(p.potongan), kategoriId: p.kategori_id, kategori: p.kategori_nama ?? '',
      bank: { nama: p.bank_nama, rekening: p.bank_rekening, atasNama: p.bank_atas_nama }, verifikasi: { nama: p.verifikasi_nama, waktu: p.verifikasi_at },
      direktur: { nama: p.direktur_nama, waktu: p.direktur_at }, rekening: p.rekening_nama, cairNama: p.cair_nama, catatan: p.catatan_terakhir, batasDirektur: batas,
      lampiran: lampiran.map((x) => ({ ...x, url: '/api/kl_lampiran?id=' + x.id })),
      riwayat: riwayat.map((r) => ({ id: r.id, aksi: r.aksi, catatan: r.catatan, oleh: r.oleh_nama, waktu: r.created_at })),
      transaksi: trx.map((t) => ({ id: t.id, rekening: t.rekening_nama, tanggal: t.tanggal, nominal: uang(t.nominal), mutasiId: t.mutasi_id })),
      boleh: { verifikasi: kelola && p.status === 'verifikasi', direktur: (u.peran === 'direktur' || u.peran === 'superadmin') && p.status === 'direktur',
        selesaikan: kelola && p.status === 'pencairan', kategori: kelola && !['selesai', 'ditolak', 'batal'].includes(p.status) },
    };
  },

  async kl_lampiran(m) {
    await need();
    const l = await q1('SELECT * FROM klaim_lampiran WHERE id=?', [i(m, 'id')]);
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

  async kl_kategori(m) {
    const u = await need(['finance']);
    const p = await klAda(i(m, 'id'));
    const k = i(m, 'kategoriId') || null;
    if (k && !(await q1('SELECT id FROM kategori_biaya WHERE id=?', [k]))) gagal('Kategori tidak ditemukan');
    await exec('UPDATE klaim SET kategori_id=? WHERE id=?', [k, p.id]);
    await logAksi(u, 'kategori_klaim', 'klaim', p.id, p.nomor);
    return { pesan: 'Kategori disimpan' };
  },

  async kl_verifikasi(m) {
    const u = await need(['finance']);
    const p = await klAda(i(m, 'id'));
    if (p.status !== 'verifikasi') gagal('Pengajuan ini tidak sedang menunggu verifikasi');
    const keputusan = s(m, 'keputusan'), catatan = s(m, 'catatan').slice(0, 1000);
    if (keputusan !== 'setuju' && !catatan) gagal('Tulis alasan / catatan untuk pengaju');
    const batas = await setgAngka('batas_direktur', 0), perluDir = batas > 0 && Number(p.nominal) > batas;
    const ke = keputusan === 'setuju' ? (perluDir ? 'direktur' : 'pencairan') : keputusan === 'revisi' ? 'revisi' : keputusan === 'tolak' ? 'ditolak' : gagal('Keputusan tidak sah');
    await ubahStatus(p, ke, catatan, u.nama, 'verifikasi_' + keputusan, keputusan === 'setuju' ? { verifikasi_nama: u.nama, verifikasi_at: new Date(), perlu_direktur: perluDir ? 1 : 0 } : {});
    await logAksi(u, 'verifikasi_' + keputusan, 'klaim', p.id, `${p.nomor} ${catatan}`.trim());
    await kabariHris(p.id);
    return { pesan: keputusan === 'setuju' ? (perluDir ? 'Diverifikasi. Menunggu persetujuan Direktur.' : 'Diverifikasi. Siap ditransfer.') : keputusan === 'revisi' ? 'Dikembalikan ke pengaju untuk revisi' : 'Pengajuan ditolak' };
  },

  async kl_direktur(m) {
    const u = await need(['direktur']);
    const p = await klAda(i(m, 'id'));
    if (p.status !== 'direktur') gagal('Pengajuan ini tidak sedang menunggu persetujuan Direktur');
    const keputusan = s(m, 'keputusan'), catatan = s(m, 'catatan').slice(0, 1000);
    if (keputusan !== 'setuju' && !catatan) gagal('Tulis alasan / catatan');
    const ke = keputusan === 'setuju' ? 'pencairan' : keputusan === 'revisi' ? 'revisi' : keputusan === 'tolak' ? 'ditolak' : gagal('Keputusan tidak sah');
    await ubahStatus(p, ke, catatan, u.nama, 'direktur_' + keputusan, keputusan === 'setuju' ? { direktur_nama: u.nama, direktur_at: new Date() } : {});
    await logAksi(u, 'direktur_' + keputusan, 'klaim', p.id, `${p.nomor} ${catatan}`.trim());
    await kabariHris(p.id);
    return { pesan: keputusan === 'setuju' ? 'Disetujui. Siap ditransfer.' : keputusan === 'revisi' ? 'Dikembalikan ke pengaju' : 'Pengajuan ditolak' };
  },

  /* transfer / serah tunai: bukti WAJIB → transaksi kas keluar → selesai */
  async kl_selesaikan(m) {
    const u = await need(['finance']);
    const p = await klAda(i(m, 'id'));
    if (p.status !== 'pencairan') gagal('Pengajuan ini belum siap ditransfer');
    const rek = await q1('SELECT * FROM rekening WHERE id=? AND aktif=1', [i(m, 'rekeningId')]);
    if (!rek) gagal(p.metode === 'tunai' ? 'Pilih kas / rekening sumber uang tunai' : 'Pilih rekening sumber dana');
    const tgl = s(m, 'tanggal') || tglWIB();
    if (!POLA_TGL.test(tgl) || tgl > tglWIB()) gagal('Tanggal tidak sah');
    const nominal = uang(m.nominal);
    if (nominal <= 0) gagal('Nominal harus lebih dari 0');
    if (nominal > Number(p.nominal) * 1.5) gagal('Nominal jauh melebihi pengajuan. Periksa kembali.');
    const bukti = Array.isArray(m.bukti) ? m.bukti as { nama?: string; data: string }[] : [];
    if (!bukti.length) gagal(p.metode === 'tunai' ? 'Unggah foto bukti penyerahan tunai terlebih dahulu' : 'Unggah bukti transfer terlebih dahulu');
    const catatan = s(m, 'catatan').slice(0, 1000);
    await transaksi(async () => {
      for (const b of bukti.slice(0, 5)) {
        const r = await simpanBerkas(dariDataUrl(b.data), 'transfer');
        await sisipkan('klaim_lampiran', { klaim_id: p.id, jenis: 'transfer', nama: namaBerkasAman(String(b.nama ?? ''), 'bukti-' + p.metode + '.' + r.path.split('.').pop()), path: r.path, mime: r.mime, ukuran: r.ukuran, sidik: r.sidik });
      }
      await sisipkan('transaksi_kas', { rekening_id: rek.id, tanggal: tgl, arah: 'keluar', nominal,
        keterangan: `${NAMA[p.jenis as Jenis]} ${p.nomor} · ${p.penerima_nama}${p.kompetisi ? ' · ' + p.kompetisi : ''}`.slice(0, 500),
        kategori_id: p.kategori_id, sumber: 'klaim', klaim_id: p.id, dibuat_nama: u.nama });
      await ubahStatus(p, 'selesai', catatan, u.nama, 'selesai', { rekening_id: rek.id, cair_nominal: nominal, cair_tanggal: tgl, cair_nama: u.nama, selesai_at: new Date() });
    });
    await logAksi(u, 'selesaikan_klaim', 'klaim', p.id, `${p.nomor} Rp${nominal} dari ${rek.nama}`);
    await kabariHris(p.id, true);
    if (p.metode === 'transfer') await cocokkanOtomatis(rek.id).catch(() => {});
    return { pesan: `Bukti tersimpan. ${NAMA[p.jenis as Jenis]} selesai.` };
  },
};
