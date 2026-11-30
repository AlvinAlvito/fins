/* Login, akun saya, pengguna, pengaturan, kategori, log aktivitas, status integrasi */
import bcrypt from 'bcryptjs';
import { exec, q, q1, sisipkan } from '@/lib/db';
import { gagal, i, s } from '@/lib/http';
import { LABEL_PERAN, logAksi, me, need, sesi, type Peran } from '@/lib/aturan';
import { semuaPengaturan, simpanPengaturan } from '@/lib/pengaturan';
import { prosesOutbox } from '@/lib/integrasi';
import type { KumpulanAksi } from '../daftar';

const PERAN: Peran[] = ['superadmin', 'finance', 'direktur', 'viewer'];
const profil = (u: Record<string, any>) => ({ id: u.id, username: u.username, nama: u.nama, email: u.email, peran: u.peran, peranLabel: LABEL_PERAN[u.peran as Peran], wajibGanti: !!u.wajib_ganti });
export function cekPassword(p: string) {
  if (p.length < 10) gagal('Password minimal 10 karakter');
  if (!/[a-zA-Z]/.test(p) || !/\d/.test(p)) gagal('Password harus berisi huruf dan angka');
}

export const aksiAkun: KumpulanAksi = {
  async login(m) {
    const username = s(m, 'username').toLowerCase(), password = String(m.password ?? '');
    if (!username || !password) gagal('Isi username dan password');
    const u = await q1('SELECT * FROM users WHERE username=?', [username]);
    if (u?.kunci_sampai && new Date(String(u.kunci_sampai).replace(' ', 'T') + '+07:00') > new Date()) gagal('Terlalu banyak percobaan. Coba lagi dalam 15 menit.', 429);
    if (!u || !u.aktif || !(await bcrypt.compare(password, u.password_hash))) {
      if (u) await exec('UPDATE users SET gagal_login=gagal_login+1, kunci_sampai=IF(gagal_login+1>=5, DATE_ADD(NOW(), INTERVAL 15 MINUTE), NULL) WHERE id=?', [u.id]);
      await logAksi(null, 'login_gagal', 'users', u?.id ?? null, username);
      gagal('Username atau password salah', 401);
    }
    await exec('UPDATE users SET gagal_login=0, kunci_sampai=NULL, login_terakhir=NOW() WHERE id=?', [u.id]);
    const ss = await sesi();
    ss.uid = u.id; ss.versi = Number(u.sesi_versi);
    await ss.save();
    await logAksi(u as never, 'login', 'users', u.id);
    return { me: profil(u) };
  },
  async logout() {
    const ss = await sesi();
    ss.destroy();
    return { ok: true };
  },
  async saya() {
    const u = await me();
    if (!u) gagal('Sesi berakhir, silakan login ulang', 401);
    return { me: profil(u), pengaturan: await semuaPengaturan() };
  },
  async ganti_password(m) {
    const u = await need();
    const lama = String(m.lama ?? ''), baru = String(m.baru ?? '');
    if (!(await bcrypt.compare(lama, u.password_hash))) gagal('Password lama salah');
    cekPassword(baru);
    if (lama === baru) gagal('Password baru harus berbeda dari password lama');
    await exec('UPDATE users SET password_hash=?, wajib_ganti=0, sesi_versi=sesi_versi+1 WHERE id=?', [await bcrypt.hash(baru, 11), u.id]);
    const ss = await sesi();
    ss.versi = Number(u.sesi_versi) + 1;
    await ss.save();
    await logAksi(u, 'ganti_password', 'users', u.id);
    return { pesan: 'Password diganti' };
  },

  /* ---------- pengguna (superadmin) ---------- */
  async pengguna_daftar() {
    await need(['superadmin']);
    return (await q('SELECT * FROM users ORDER BY aktif DESC, peran, nama')).map((u) => ({ ...profil(u), aktif: !!u.aktif, loginTerakhir: u.login_terakhir }));
  },
  async pengguna_simpan(m) {
    const u = await need(['superadmin']);
    const id = i(m, 'id'), nama = s(m, 'nama').slice(0, 120), username = s(m, 'username').toLowerCase(), peran = s(m, 'peran') as Peran;
    if (nama.length < 2) gagal('Nama wajib diisi');
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) gagal('Username 3–40 karakter: huruf kecil, angka, titik, garis');
    if (!PERAN.includes(peran)) gagal('Peran tidak sah');
    if (await q1('SELECT id FROM users WHERE username=? AND id<>?', [username, id])) gagal('Username sudah dipakai');
    const aktif = m.aktif === false ? 0 : 1, email = s(m, 'email').slice(0, 150);
    if (id) {
      if (id === u.id && (peran !== 'superadmin' || !aktif)) gagal('Anda tidak bisa menurunkan peran / menonaktifkan akun sendiri');
      await exec('UPDATE users SET nama=?, username=?, email=?, peran=?, aktif=?, sesi_versi=sesi_versi+IF(aktif<>? OR peran<>?, 1, 0) WHERE id=?', [nama, username, email, peran, aktif, aktif, peran, id]);
      await logAksi(u, 'ubah_pengguna', 'users', id, `${username} · ${peran}${aktif ? '' : ' · nonaktif'}`);
      return { pesan: 'Pengguna diperbarui' };
    }
    const password = String(m.password ?? '');
    cekPassword(password);
    const baru = await sisipkan('users', { nama, username, email, peran, aktif, password_hash: await bcrypt.hash(password, 11), wajib_ganti: 1 });
    await logAksi(u, 'tambah_pengguna', 'users', baru, `${username} · ${peran}`);
    return { pesan: 'Pengguna ditambahkan. Ia wajib mengganti password saat login pertama.' };
  },
  async pengguna_reset(m) {
    const u = await need(['superadmin']);
    const t = await q1('SELECT * FROM users WHERE id=?', [i(m, 'id')]);
    if (!t) gagal('Pengguna tidak ditemukan', 404);
    const password = String(m.password ?? '');
    cekPassword(password);
    await exec('UPDATE users SET password_hash=?, wajib_ganti=1, sesi_versi=sesi_versi+1, gagal_login=0, kunci_sampai=NULL WHERE id=?', [await bcrypt.hash(password, 11), t.id]);
    await logAksi(u, 'reset_password', 'users', t.id, t.username);
    return { pesan: `Password ${t.username} direset. Ia wajib menggantinya saat login.` };
  },

  /* ---------- pengaturan & kategori ---------- */
  async pengaturan_simpan(m) {
    const u = await need(['superadmin']);
    const batas = Math.max(0, Math.round(Number(m.batasDirektur) || 0)), lpj = Math.max(1, Math.min(90, i(m, 'lpjHari', 7)));
    const nama = s(m, 'namaOrganisasi').slice(0, 150) || 'Yayasan Pendidikan POSI';
    const lama = await semuaPengaturan();
    await simpanPengaturan('batas_direktur', String(batas));
    await simpanPengaturan('lpj_hari', String(lpj));
    await simpanPengaturan('nama_organisasi', nama);
    await logAksi(u, 'ubah_pengaturan', 'settings', null, '', lama, { batas_direktur: batas, lpj_hari: lpj, nama_organisasi: nama });
    return { pesan: 'Pengaturan disimpan' };
  },
  async kategori_daftar() {
    await need();
    return (await q('SELECT * FROM kategori_biaya ORDER BY aktif DESC, urut, nama')).map((k) => ({ id: k.id, nama: k.nama, arah: k.arah, aktif: !!k.aktif }));
  },
  async kategori_simpan(m) {
    const u = await need(['finance']);
    const id = i(m, 'id'), nama = s(m, 'nama').slice(0, 100), arah = s(m, 'arah', 'keluar');
    if (nama.length < 2) gagal('Nama kategori wajib diisi');
    if (!['keluar', 'masuk', 'keduanya'].includes(arah)) gagal('Jenis kategori tidak sah');
    if (await q1('SELECT id FROM kategori_biaya WHERE nama=? AND id<>?', [nama, id])) gagal('Kategori dengan nama itu sudah ada');
    if (id) await exec('UPDATE kategori_biaya SET nama=?, arah=?, aktif=? WHERE id=?', [nama, arah, m.aktif === false ? 0 : 1, id]);
    else await sisipkan('kategori_biaya', { nama, arah, urut: 50 });
    await logAksi(u, id ? 'ubah_kategori' : 'tambah_kategori', 'kategori', id || null, nama);
    return { pesan: 'Kategori disimpan' };
  },
  async log_daftar(m) {
    await need(['superadmin']);
    const cari = s(m, 'cari'), p: unknown[] = [];
    const w = cari ? (p.push('%' + cari + '%', '%' + cari + '%', '%' + cari + '%'), 'WHERE user_nama LIKE ? OR aksi LIKE ? OR keterangan LIKE ?') : '';
    return (await q(`SELECT id, user_nama, aksi, objek, objek_id, keterangan, ip, created_at FROM log_aktivitas ${w} ORDER BY id DESC LIMIT 300`, p))
      .map((x) => ({ id: x.id, oleh: x.user_nama, aksi: x.aksi, objek: x.objek, objekId: x.objek_id, keterangan: x.keterangan, ip: x.ip, waktu: x.created_at }));
  },
  async integrasi_status() {
    await need(['superadmin']);
    const r = await q1("SELECT SUM(status='antri') antri, SUM(status='gagal') gagal, SUM(status='terkirim') terkirim, MAX(terkirim_at) terakhir FROM integrasi_outbox");
    const galat = await q("SELECT jenis, kunci, percobaan, galat, kirim_berikut FROM integrasi_outbox WHERE status<>'terkirim' ORDER BY id DESC LIMIT 20");
    return { antri: Number(r?.antri ?? 0), gagal: Number(r?.gagal ?? 0), terkirim: Number(r?.terkirim ?? 0), terakhir: r?.terakhir ?? null,
      tertunda: galat, hrisUrl: process.env.HRIS_URL || '', siap: (process.env.INTEGRASI_RAHASIA || '').length >= 32 };
  },
  async integrasi_kirim_ulang() {
    const u = await need(['superadmin']);
    await exec("UPDATE integrasi_outbox SET status='antri', kirim_berikut=NOW() WHERE status IN ('antri','gagal')");
    const n = await prosesOutbox();
    await logAksi(u, 'kirim_ulang_integrasi', 'integrasi', null, `${n} terkirim`);
    return { pesan: `${n} pesan terkirim ke HRIS` };
  },
};
