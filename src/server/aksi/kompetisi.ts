/* Data Kompetisi: dikelola Finance (Super Admin / Finance), dibaca semua pengguna FINS,
   dan dikirim ke HRIS (integrasi "kompetisi.daftar") sebagai pilihan kompetisi di form Refund & Cashback.
   Pengajuan menyimpan nama kompetisi sebagai teks: mengubah / menghapus di sini tidak mengubah pengajuan lama. */
import { exec, q, q1, type Baris } from '@/lib/db';
import { gagal, i, s } from '@/lib/http';
import { bisaKelola, logAksi, need } from '@/lib/aturan';
import { POLA_TGL } from '@/lib/waktu';
import type { KumpulanAksi } from '../daftar';

const tgl = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : '');
const bentuk = (r: Baris) => ({ id: Number(r.id), nama: String(r.nama), jenis: r.jenis as 'online' | 'offline', tanggal: tgl(r.tanggal), dipakai: Number(r.dipakai ?? 0), dibuatOleh: String(r.dibuat_nama ?? '') });

/* daftar terurut dari pelaksanaan terbaru; dipakai juga oleh integrasi HRIS */
export async function daftarKompetisi() {
  return (await q(`SELECT k.*, (SELECT COUNT(*) FROM klaim c WHERE c.kompetisi=k.nama) dipakai FROM kompetisi k ORDER BY k.tanggal DESC, k.id DESC`)).map(bentuk);
}

/* karyawan menambah kompetisi dari form Refund / Cashback HRIS (integrasi "kompetisi.tambah").
   Nama yang sudah ada (tanpa beda huruf besar/kecil) tidak digandakan: kompetisi lama itu yang dipakai. */
export async function tambahKompetisiDariHris(d: Record<string, any>) {
  const nama = String(d.nama ?? '').replace(/\s+/g, ' ').trim().slice(0, 160), jenis = String(d.jenis ?? ''), tanggal = String(d.tanggal ?? '');
  const oleh = String(d.oleh ?? '').trim().slice(0, 100);
  if (nama.length < 3) gagal('Tulis nama kompetisi');
  if (jenis !== 'online' && jenis !== 'offline') gagal('Pilih jenis: online atau offline');
  if (!POLA_TGL.test(tanggal)) gagal('Isi tanggal pelaksanaan');
  const ada = await q1('SELECT * FROM kompetisi WHERE LOWER(nama)=LOWER(?)', [nama]);
  if (ada) return { nama: String(ada.nama), jenis: ada.jenis, tanggal: tgl(ada.tanggal), sudahAda: true };
  const r = await exec('INSERT INTO kompetisi (nama, jenis, tanggal, dibuat_nama) VALUES (?,?,?,?)', [nama, jenis, tanggal, `${oleh || 'Karyawan'} (HRIS)`.slice(0, 120)]);
  await logAksi(null, 'tambah_kompetisi', 'kompetisi', r.insertId, `${nama} (${jenis}, ${tanggal}) ditambahkan ${oleh || 'karyawan'} lewat HRIS`);
  return { nama, jenis, tanggal, sudahAda: false };
}

export const aksiKompetisi: KumpulanAksi = {
  async kompetisi_daftar() {
    const u = await need();
    return { item: await daftarKompetisi(), bolehKelola: bisaKelola(u) };
  },

  async kompetisi_simpan(m) {
    const u = await need(['finance']);
    const id = i(m, 'id'), nama = s(m, 'nama').replace(/\s+/g, ' ').trim().slice(0, 160), jenis = s(m, 'jenis'), tanggal = s(m, 'tanggal');
    if (nama.length < 3) gagal('Tulis nama kompetisi');
    if (jenis !== 'online' && jenis !== 'offline') gagal('Pilih jenis: online atau offline');
    if (!POLA_TGL.test(tanggal)) gagal('Isi tanggal pelaksanaan');
    const lama = id ? await q1('SELECT * FROM kompetisi WHERE id=?', [id]) : null;
    if (id && !lama) gagal('Kompetisi tidak ditemukan', 404);
    const ganda = await q1('SELECT id FROM kompetisi WHERE LOWER(nama)=LOWER(?) AND id<>?', [nama, id || 0]);
    if (ganda) gagal(`Kompetisi "${nama}" sudah ada`);
    if (lama) {
      await exec('UPDATE kompetisi SET nama=?, jenis=?, tanggal=? WHERE id=?', [nama, jenis, tanggal, id]);
      await logAksi(u, 'ubah_kompetisi', 'kompetisi', id, `${lama.nama} → ${nama} (${jenis}, ${tanggal})`, lama, { nama, jenis, tanggal });
    } else {
      const r = await exec('INSERT INTO kompetisi (nama, jenis, tanggal, dibuat_nama) VALUES (?,?,?,?)', [nama, jenis, tanggal, u.nama.slice(0, 120)]);
      await logAksi(u, 'tambah_kompetisi', 'kompetisi', r.insertId, `${nama} (${jenis}, ${tanggal})`);
    }
    return { pesan: `Kompetisi "${nama}" ${lama ? 'diperbarui' : 'ditambahkan'}` };
  },

  async kompetisi_hapus(m) {
    const u = await need(['finance']);
    const k = await q1('SELECT * FROM kompetisi WHERE id=?', [i(m, 'id')]);
    if (!k) gagal('Kompetisi tidak ditemukan', 404);
    await exec('DELETE FROM kompetisi WHERE id=?', [k.id]);
    await logAksi(u, 'hapus_kompetisi', 'kompetisi', k.id, `${k.nama} (${k.jenis}, ${tgl(k.tanggal)})`, k);
    return { pesan: `Kompetisi "${k.nama}" dihapus. Pengajuan lama yang memakai nama ini tidak berubah.` };
  },
};
