/* data awal halaman (server component): pengguna yang login + pengaturan */
import { me } from './aturan';
import { jalankanDalamKonteks } from './konteks';
import { LABEL_PERAN } from './aturan';
import { semuaPengaturan } from './pengaturan';

export async function dataAwal() {
  return jalankanDalamKonteks({ ip: '', ua: '' }, async () => {
    const u = await me();
    return {
      me: u ? { id: u.id, username: u.username, nama: u.nama, email: u.email, peran: u.peran, peranLabel: LABEL_PERAN[u.peran], wajibGanti: !!u.wajib_ganti } : null,
      settings: await semuaPengaturan(),
    };
  });
}
