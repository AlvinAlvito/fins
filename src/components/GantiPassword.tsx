'use client';
import { useState } from 'react';
import { useAplikasi } from './Aplikasi';
import { Ikon } from './Ikon';
import { api } from '@/lib/klien/api';

/* ganti password; `wajib` = tampil penuh saat login pertama / setelah direset */
export function GantiPassword({ wajib = false }: { wajib?: boolean }) {
  const { me, setMe, toast, galat } = useAplikasi();
  const [v, setV] = useState({ lama: '', baru: '', ulang: '' }), [kirim, setKirim] = useState(false);
  const simpan = async () => {
    if (v.baru !== v.ulang) { toast('Ulangi password baru dengan sama persis', true); return; }
    setKirim(true);
    try {
      const r = await api<{ pesan: string }>('ganti_password', { lama: v.lama, baru: v.baru });
      toast(r.pesan); setV({ lama: '', baru: '', ulang: '' });
      if (me) setMe({ ...me, wajibGanti: false });
    } catch (e) { galat(e); } finally { setKirim(false); }
  };
  return (<>
    <h3><Ikon n="key-round" />{wajib ? 'Buat password baru' : 'Ganti password'}</h3>
    {wajib && <div className="note">Demi keamanan, ganti password sementara Anda sebelum memakai FINS.</div>}
    <label>Password {wajib ? 'sementara' : 'lama'}</label><input type="password" autoComplete="current-password" value={v.lama} onChange={(e) => setV({ ...v, lama: e.target.value })} />
    <label>Password baru <span className="tiny muted">(minimal 10 karakter, huruf & angka)</span></label>
    <input type="password" autoComplete="new-password" value={v.baru} onChange={(e) => setV({ ...v, baru: e.target.value })} />
    <label>Ulangi password baru</label><input type="password" autoComplete="new-password" value={v.ulang} onChange={(e) => setV({ ...v, ulang: e.target.value })}
      onKeyDown={(e) => { if (e.key === 'Enter') void simpan(); }} />
    <button className="btn" style={{ marginTop: 14 }} disabled={kirim || !v.lama || !v.baru} onClick={simpan}><Ikon n="check" />Simpan password</button>
  </>);
}
