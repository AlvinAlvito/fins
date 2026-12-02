'use client';
/* Tombol bersama untuk menu pengajuan (Dana, Refund, Cashback):
   - TombolZip   : unduh semua bukti pada filter daftar → ZIP berisi folder "Bukti TF" dan "Bukti Pengajuan"
   - TombolHapus : hapus permanen (khusus Super Admin; untuk membersihkan data uji coba) */
import { useState } from 'react';
import { isSuper, useAplikasi } from './Aplikasi';
import { Ikon } from './Ikon';
import { api } from '@/lib/klien/api';

/* POST yang jawabannya berkas → diunduh browser. Galat dari server (JSON) dilempar sebagai Error. */
export async function unduhPost(aksi: string, body: Record<string, unknown>, cadangan = 'unduhan') {
  const r = await fetch('/api/' + aksi, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) });
  if (!r.ok) { let m = 'Gagal mengunduh berkas'; try { m = (await r.json()).error || m; } catch { /* */ } throw new Error(m); }
  const b = await r.blob(), cd = r.headers.get('Content-Disposition') ?? '';
  const nama = decodeURIComponent(cd.match(/filename\*=UTF-8''([^;]+)/)?.[1] ?? cadangan);
  const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = nama; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return { nama, headers: r.headers };
}

export function TombolZip({ jenis, filter, adaTanggal }: { jenis: 'dana' | 'refund' | 'cashback'; filter: Record<string, unknown>; adaTanggal: boolean }) {
  const { galat, toast, yakin } = useAplikasi();
  const [sibuk, setSibuk] = useState(false);
  const unduh = async () => {
    if (!adaTanggal && !(await yakin('Unduh bukti semua tanggal?', 'Filter tanggal belum dipilih (Per hari / Per bulan), jadi semua bukti pada tab & filter ini ikut diunduh. Bisa besar.', { ya: 'Unduh semua' }))) return;
    setSibuk(true);
    try {
      const { nama, headers } = await unduhPost('lap_bukti_zip', { jenis, ...filter }, 'bukti.zip');
      toast(`ZIP diunduh: ${nama} · ${headers.get('X-Jumlah-Tf') ?? 0} bukti TF, ${headers.get('X-Jumlah-Pengajuan') ?? 0} bukti pengajuan`);
    } catch (e) { galat(e); } finally { setSibuk(false); }
  };
  return <button type="button" className="btn ghost sm auto" onClick={unduh} disabled={sibuk} title="Unduh semua bukti (transfer Finance & lampiran pengaju) sesuai filter, dalam satu ZIP">
    {sibuk ? <span className="spin" /> : <Ikon n="download" />}Bukti (ZIP)</button>;
}

export function TombolHapus({ jenis, id, nomor, selesai, ikonSaja }: { jenis: 'dana' | 'klaim'; id: number; nomor: string; selesai: () => void; ikonSaja?: boolean }) {
  const { me, galat, toast, yakin, muatInbox } = useAplikasi();
  const [sibuk, setSibuk] = useState(false);
  if (!isSuper(me)) return null;
  const hapus = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!(await yakin(`Hapus ${nomor || 'pengajuan ini'}?`, 'Dihapus permanen: data, lampiran, riwayat, dan transaksi kas pencairannya (mutasi bank yang sudah dicocokkan dikembalikan). Salinan di HRIS juga ikut dihapus.', { ya: 'Hapus permanen' }))) return;
    setSibuk(true);
    try { const r = await api<{ pesan: string }>(jenis === 'dana' ? 'pd_hapus' : 'kl_hapus', { id }); toast(r.pesan); muatInbox(); selesai(); }
    catch (er) { galat(er); } finally { setSibuk(false); }
  };
  return ikonSaja
    ? <button type="button" className="fins-hapus" onClick={hapus} disabled={sibuk} title={`Hapus ${nomor}`} aria-label={`Hapus ${nomor}`}>{sibuk ? <span className="spin" /> : <Ikon n="trash-2" />}</button>
    : <button type="button" className="btn ghost sm auto fins-hapus-btn" onClick={hapus} disabled={sibuk}>{sibuk ? <span className="spin" /> : <Ikon n="trash-2" />}Hapus</button>;
}
