/* Kas & Bank: rekening (bank / kas kecil), transaksi kas, saldo berjalan.
   Saldo rekening = saldo awal + transaksi masuk − transaksi keluar (sejak tanggal saldo awal, transaksi yang tidak dibatalkan).
   Transaksi tidak pernah dihapus: dibatalkan dengan alasan (tercatat di log). */
import { exec, q, q1, sisipkan, type Baris } from '@/lib/db';
import { gagal, i, s } from '@/lib/http';
import { logAksi, need } from '@/lib/aturan';
import { POLA_TGL, tglWIB } from '@/lib/waktu';
import type { KumpulanAksi } from '../daftar';

const uang = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;

export async function saldoRekening(): Promise<Baris[]> {
  return q(`SELECT r.*,
      r.saldo_awal + COALESCE((SELECT SUM(IF(t.arah='masuk', t.nominal, -t.nominal)) FROM transaksi_kas t WHERE t.rekening_id=r.id AND t.batal=0 AND t.tanggal >= r.tgl_saldo_awal), 0) saldo,
      (SELECT m.saldo FROM mutasi_bank m WHERE m.rekening_id=r.id AND m.saldo IS NOT NULL ORDER BY m.waktu DESC, m.id DESC LIMIT 1) saldo_bank,
      (SELECT MAX(m.waktu) FROM mutasi_bank m WHERE m.rekening_id=r.id) mutasi_terakhir,
      (SELECT COUNT(*) FROM mutasi_bank m WHERE m.rekening_id=r.id AND m.status='baru') mutasi_baru
    FROM rekening r ORDER BY r.aktif DESC, r.jenis, r.nama`);
}
const barisRek = (r: Baris) => ({ id: r.id, jenis: r.jenis, nama: r.nama, bank: r.bank, nomor: r.nomor, atasNama: r.atas_nama, saldoAwal: uang(r.saldo_awal),
  tglSaldoAwal: r.tgl_saldo_awal, aktif: !!r.aktif, saldo: uang(r.saldo), saldoBank: r.saldo_bank == null ? null : uang(r.saldo_bank),
  mutasiTerakhir: r.mutasi_terakhir, mutasiBaru: Number(r.mutasi_baru ?? 0) });

export const aksiKas: KumpulanAksi = {
  async rek_daftar() {
    await need();
    return (await saldoRekening()).map(barisRek);
  },

  async rek_simpan(m) {
    const u = await need(['finance']);
    const id = i(m, 'id'), jenis = s(m, 'jenis', 'bank'), nama = s(m, 'nama').slice(0, 100);
    if (!['bank', 'kas'].includes(jenis)) gagal('Jenis rekening tidak sah');
    if (nama.length < 2) gagal('Nama rekening wajib diisi (mis. Mandiri Operasional)');
    const tgl = s(m, 'tglSaldoAwal');
    if (!POLA_TGL.test(tgl)) gagal('Tanggal saldo awal wajib diisi');
    const data = { jenis, nama, bank: s(m, 'bank').slice(0, 60), nomor: s(m, 'nomor').replace(/[^\d-]/g, '').slice(0, 40), atas_nama: s(m, 'atasNama').slice(0, 120),
      saldo_awal: uang(m.saldoAwal), tgl_saldo_awal: tgl, aktif: m.aktif === false ? 0 : 1 };
    if (id) {
      const lama = await q1('SELECT * FROM rekening WHERE id=?', [id]);
      if (!lama) gagal('Rekening tidak ditemukan', 404);
      await exec(`UPDATE rekening SET ${Object.keys(data).map((k) => `${k}=:${k}`).join(',')} WHERE id=:__id`, { ...data, __id: id });
      await logAksi(u, 'ubah_rekening', 'rekening', id, nama, lama, data);
      return { pesan: 'Rekening diperbarui' };
    }
    const baru = await sisipkan('rekening', data);
    await logAksi(u, 'tambah_rekening', 'rekening', baru, nama, undefined, data);
    return { pesan: 'Rekening ditambahkan', id: baru };
  },

  async trx_daftar(m) {
    await need();
    const w = ['t.batal=0'], p: unknown[] = [];
    if (m.semua) w.length = 0;
    if (i(m, 'rekeningId')) { w.push('t.rekening_id=?'); p.push(i(m, 'rekeningId')); }
    const dari = s(m, 'dari'), sampai = s(m, 'sampai');
    if (POLA_TGL.test(dari)) { w.push('t.tanggal>=?'); p.push(dari); }
    if (POLA_TGL.test(sampai)) { w.push('t.tanggal<=?'); p.push(sampai); }
    if (s(m, 'arah') === 'masuk' || s(m, 'arah') === 'keluar') { w.push('t.arah=?'); p.push(s(m, 'arah')); }
    if (i(m, 'kategoriId')) { w.push('t.kategori_id=?'); p.push(i(m, 'kategoriId')); }
    const cari = s(m, 'cari');
    if (cari) { w.push('t.keterangan LIKE ?'); p.push('%' + cari.replace(/[\\%_]/g, '\\$&') + '%'); }
    const l = await q(`SELECT t.*, r.nama rekening_nama, k.nama kategori_nama, pd.nomor pd_nomor FROM transaksi_kas t JOIN rekening r ON r.id=t.rekening_id
      LEFT JOIN kategori_biaya k ON k.id=t.kategori_id LEFT JOIN pengajuan_dana pd ON pd.id=t.pengajuan_id
      ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY t.tanggal DESC, t.id DESC LIMIT 1000`, p);
    const masuk = l.filter((x) => !x.batal && x.arah === 'masuk').reduce((a, x) => a + Number(x.nominal), 0);
    const keluar = l.filter((x) => !x.batal && x.arah === 'keluar').reduce((a, x) => a + Number(x.nominal), 0);
    return {
      item: l.map((t) => ({ id: t.id, rekeningId: t.rekening_id, rekening: t.rekening_nama, tanggal: t.tanggal, arah: t.arah, nominal: uang(t.nominal), keterangan: t.keterangan,
        kategoriId: t.kategori_id, kategori: t.kategori_nama ?? '', sumber: t.sumber, pengajuanId: t.pengajuan_id, pdNomor: t.pd_nomor ?? '', mutasiId: t.mutasi_id,
        batal: !!t.batal, batalAlasan: t.batal_alasan, oleh: t.dibuat_nama })),
      ringkas: { masuk: uang(masuk), keluar: uang(keluar), jumlah: l.length },
    };
  },

  /* transaksi manual (biaya admin bank, setoran kas kecil, pemasukan lain, dll.) */
  async trx_simpan(m) {
    const u = await need(['finance']);
    const rek = await q1('SELECT * FROM rekening WHERE id=? AND aktif=1', [i(m, 'rekeningId')]);
    if (!rek) gagal('Pilih rekening');
    const tgl = s(m, 'tanggal');
    if (!POLA_TGL.test(tgl) || tgl > tglWIB()) gagal('Tanggal tidak sah');
    if (tgl < String(rek.tgl_saldo_awal)) gagal('Tanggal sebelum tanggal saldo awal rekening');
    const arah = s(m, 'arah');
    if (!['masuk', 'keluar'].includes(arah)) gagal('Pilih uang masuk atau keluar');
    const nominal = uang(m.nominal);
    if (nominal <= 0) gagal('Nominal harus lebih dari 0');
    const ket = s(m, 'keterangan').slice(0, 500);
    if (ket.length < 3) gagal('Tulis keterangan transaksi');
    const kat = i(m, 'kategoriId') || null;
    const id = await sisipkan('transaksi_kas', { rekening_id: rek.id, tanggal: tgl, arah, nominal, keterangan: ket, kategori_id: kat, sumber: 'manual', dibuat_nama: u.nama });
    await logAksi(u, 'tambah_transaksi', 'transaksi', id, `${arah} Rp${nominal} ${ket}`);
    // pindah antar-rekening: catat pasangan transaksinya di rekening tujuan
    const tujuan = i(m, 'tujuanId');
    if (tujuan) {
      const rt = await q1('SELECT * FROM rekening WHERE id=? AND aktif=1', [tujuan]);
      if (!rt || rt.id === rek.id) gagal('Rekening tujuan tidak sah');
      await sisipkan('transaksi_kas', { rekening_id: rt.id, tanggal: tgl, arah: arah === 'keluar' ? 'masuk' : 'keluar', nominal, keterangan: `${ket} (pindah dari ${rek.nama})`.slice(0, 500), kategori_id: kat, sumber: 'manual', dibuat_nama: u.nama });
    }
    return { pesan: 'Transaksi dicatat', id };
  },

  async trx_batal(m) {
    const u = await need(['finance']);
    const t = await q1('SELECT * FROM transaksi_kas WHERE id=?', [i(m, 'id')]);
    if (!t) gagal('Transaksi tidak ditemukan', 404);
    if (t.batal) gagal('Transaksi sudah dibatalkan');
    if (t.sumber === 'pencairan') gagal('Transaksi pencairan tidak bisa dibatalkan di sini');
    const alasan = s(m, 'alasan').slice(0, 300);
    if (alasan.length < 3) gagal('Tulis alasan pembatalan');
    await exec('UPDATE transaksi_kas SET batal=1, batal_alasan=?, mutasi_id=NULL WHERE id=?', [alasan, t.id]);
    if (t.mutasi_id) await exec("UPDATE mutasi_bank SET status='baru', cocok_jenis=NULL, cocok_id=NULL, cocok_skor=NULL, cocok_oleh='' WHERE id=?", [t.mutasi_id]);
    await logAksi(u, 'batal_transaksi', 'transaksi', t.id, alasan, t);
    return { pesan: 'Transaksi dibatalkan' };
  },
};
