/* Sesi login, peran, dan log aktivitas FINS.
   Peran:
   - superadmin : semua hak, termasuk pengguna & pengaturan
   - finance    : verifikasi, pencairan, LPJ, kas & bank, mutasi
   - direktur   : persetujuan direktur (nominal di atas batas) + melihat semua
   - viewer     : hanya melihat */
import { getIronSession, type SessionOptions } from 'iron-session';
import { cookies } from 'next/headers';
import { exec, q1, type Baris } from './db';
import { gagal } from './http';
import { konteks, simpanSementara } from './konteks';

export type Peran = 'superadmin' | 'finance' | 'direktur' | 'viewer';
export type User = Baris & { id: number; username: string; nama: string; peran: Peran };
export const LABEL_PERAN: Record<Peran, string> = { superadmin: 'Super Admin', finance: 'Finance', direktur: 'Direktur', viewer: 'Viewer' };

interface DataSesi { uid?: number; versi?: number }
const opsiSesi: SessionOptions = {
  password: process.env.SESSION_SECRET || '',
  cookieName: 'POSIFINS',
  cookieOptions: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' && process.env.COOKIE_TIDAK_AMAN !== '1', path: '/' },
  ttl: 60 * 60 * 12,   // 12 jam: data keuangan, sesi lebih pendek dari HRIS
};
export async function sesi() {
  if ((opsiSesi.password as string).length < 32) throw new Error('SESSION_SECRET minimal 32 karakter');
  return getIronSession<DataSesi>(await cookies(), opsiSesi);
}

export async function me(): Promise<User | null> {
  return simpanSementara('me', async () => {
    const ss = await sesi();
    if (!ss.uid) return null;
    const u = await q1<User>('SELECT * FROM users WHERE id=? AND aktif=1', [ss.uid]);
    // password diganti / sesi dicabut -> sesi lama tidak berlaku lagi
    if (!u || Number(u.sesi_versi) !== Number(ss.versi)) return null;
    return u;
  });
}

/* need(): wajib login; need(['finance']) = peran tsb (superadmin selalu boleh) */
export async function need(peran?: Peran[]): Promise<User> {
  const u = await me();
  if (!u) gagal('Sesi berakhir, silakan login ulang', 401);
  if (u.wajib_ganti && konteks()?.aksi !== 'ganti_password' && konteks()?.aksi !== 'saya' && konteks()?.aksi !== 'logout') gagal('Ganti password Anda terlebih dulu', 403);
  if (peran && u.peran !== 'superadmin' && !peran.includes(u.peran)) gagal('Anda tidak berwenang', 403);
  return u;
}
export const bisaKelola = (u: User) => u.peran === 'superadmin' || u.peran === 'finance';

export async function logAksi(u: Pick<User, 'id' | 'nama'> | null, aksi: string, objek = '', objekId: number | null = null, keterangan = '', lama?: unknown, baru?: unknown) {
  await exec('INSERT INTO log_aktivitas (user_id,user_nama,aksi,objek,objek_id,keterangan,data_lama,data_baru,ip) VALUES (?,?,?,?,?,?,?,?,?)',
    [u?.id ?? null, (u?.nama ?? 'sistem').slice(0, 120), aksi.slice(0, 60), objek.slice(0, 60), objekId, keterangan.slice(0, 500),
      lama === undefined ? null : JSON.stringify(lama), baru === undefined ? null : JSON.stringify(baru), (konteks()?.ip ?? '').slice(0, 45)]);
}
