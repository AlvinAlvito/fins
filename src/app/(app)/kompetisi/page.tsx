'use client';
/* Data Kompetisi: nama, jenis (online / offline), tanggal pelaksanaan. Menjadi pilihan kompetisi di form Refund & Cashback HRIS. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAplikasi } from '@/components/Aplikasi';
import { Ikon } from '@/components/Ikon';
import { api } from '@/lib/klien/api';
import { tglPendek, todayStr } from '@/lib/klien/format';

type Kompetisi = { id: number; nama: string; jenis: 'online' | 'offline'; tanggal: string; dipakai: number; dibuatOleh: string };

export default function DataKompetisi() {
  const { galat, bukaSheet } = useAplikasi();
  const [d, setD] = useState<{ item: Kompetisi[]; bolehKelola: boolean } | null>(null);
  const [cari, setCari] = useState(''), [jenis, setJenis] = useState('');
  const muat = useCallback(() => api<{ item: Kompetisi[]; bolehKelola: boolean }>('kompetisi_daftar', {}, true).then(setD).catch(galat), [galat]);
  useEffect(() => { muat(); }, [muat]);
  const kini = todayStr();
  const tampil = useMemo(() => (d?.item ?? []).filter((k) => (!jenis || k.jenis === jenis) && (!cari.trim() || k.nama.toLowerCase().includes(cari.trim().toLowerCase()))), [d, cari, jenis]);
  const buka = (k?: Kompetisi) => bukaSheet(<FormKompetisi k={k} selesai={muat} />);
  return (
    <div className="card">
      <div className="fins-kepala">
        <h3 style={{ margin: 0 }}><Ikon n="trophy" />Data Kompetisi</h3>
        {d?.bolehKelola && <button type="button" className="btn sm auto" onClick={() => buka()}><Ikon n="plus" />Tambah kompetisi</button>}
      </div>
      <div className="tiny muted" style={{ margin: '6px 0 12px' }}>Daftar ini muncul sebagai pilihan <b>kompetisi</b> di form Pengajuan Refund &amp; Cashback di HRIS, urut dari pelaksanaan terbaru. Karyawan juga bisa menambah kompetisi baru dari HRIS (ditandai &quot;ditambahkan … (HRIS)&quot;); periksa &amp; rapikan bila perlu.</div>
      <div className="fins-filter fins-filter-pd">
        <div className="fins-cari"><Ikon n="search" /><input placeholder="Cari nama kompetisi…" value={cari} onChange={(e) => setCari(e.target.value)} />
          {cari && <button type="button" onClick={() => setCari('')} aria-label="Hapus pencarian"><Ikon n="x" /></button>}</div>
        <select value={jenis} onChange={(e) => setJenis(e.target.value)}><option value="">Semua jenis</option><option value="online">Online</option><option value="offline">Offline</option></select>
      </div>
      {!d ? <div className="skel" style={{ height: 200 }} /> : !tampil.length
        ? <div className="empty"><Ikon n="trophy" />{d.item.length ? 'Tidak ada kompetisi pada pencarian ini.' : 'Belum ada data kompetisi. Tambahkan agar bisa dipilih di HRIS.'}</div>
        : <div className="tblwrap"><table><thead><tr><th>Nama kompetisi</th><th>Jenis</th><th>Tanggal pelaksanaan</th><th style={{ textAlign: 'right' }}>Dipakai</th>{d.bolehKelola && <th />}</tr></thead><tbody>
          {tampil.map((k) => (
            <tr key={k.id}>
              <td><b>{k.nama}</b>{/\(HRIS\)$/.test(k.dibuatOleh) && <div className="tiny muted">ditambahkan {k.dibuatOleh}</div>}</td>
              <td><span className={'badge ' + (k.jenis === 'online' ? 'b-blue' : 'b-purple')}>{k.jenis === 'online' ? 'Online' : 'Offline'}</span></td>
              <td>{tglPendek(k.tanggal)}{k.tanggal >= kini && <span className="badge b-green" style={{ marginLeft: 6 }}>{k.tanggal === kini ? 'hari ini' : 'akan datang'}</span>}</td>
              <td style={{ textAlign: 'right' }}>{k.dipakai ? `${k.dipakai} pengajuan` : <span className="muted">—</span>}</td>
              {d.bolehKelola && <td style={{ width: 1, whiteSpace: 'nowrap' }}><button type="button" className="btn ghost sm auto" onClick={() => buka(k)}><Ikon n="pencil" />Ubah</button></td>}
            </tr>))}
        </tbody></table></div>}
    </div>
  );
}

function FormKompetisi({ k, selesai }: { k?: Kompetisi; selesai: () => void }) {
  const { tutupSheet, toast, galat, yakin } = useAplikasi();
  const [v, setV] = useState({ nama: k?.nama ?? '', jenis: k?.jenis ?? 'offline', tanggal: k?.tanggal ?? todayStr() });
  const [kirim, setKirim] = useState(false);
  const simpan = () => { setKirim(true); api<{ pesan: string }>('kompetisi_simpan', { id: k?.id ?? 0, ...v }).then((r) => { tutupSheet(); toast(r.pesan); selesai(); }).catch((e) => { galat(e); setKirim(false); }); };
  const hapus = async () => {
    if (!k || !(await yakin(`Hapus kompetisi "${k.nama}"?`, k.dipakai ? `Sudah dipakai ${k.dipakai} pengajuan; pengajuan itu tetap menyimpan nama kompetisinya.` : 'Tidak lagi muncul sebagai pilihan di HRIS.', { ya: 'Hapus' }))) return;
    api<{ pesan: string }>('kompetisi_hapus', { id: k.id }).then((r) => { tutupSheet(); toast(r.pesan); selesai(); }).catch(galat);
  };
  return (<>
    <div className="fins-bar"><b>{k ? 'Ubah kompetisi' : 'Tambah kompetisi'}</b><button type="button" className="btn ghost sm auto" onClick={tutupSheet}><Ikon n="x" />Tutup</button></div>
    <label>Nama kompetisi</label><input value={v.nama} maxLength={160} onChange={(e) => setV({ ...v, nama: e.target.value })} placeholder="mis. Tapteng Science Olympiad 2026" autoFocus />
    <label>Jenis</label>
    <div className="seg">
      <button type="button" className={v.jenis === 'offline' ? 'on' : ''} onClick={() => setV({ ...v, jenis: 'offline' })}><Ikon n="building-2" />Offline</button>
      <button type="button" className={v.jenis === 'online' ? 'on' : ''} onClick={() => setV({ ...v, jenis: 'online' })}><Ikon n="monitor" />Online</button></div>
    <label>Tanggal pelaksanaan</label><input type="date" value={v.tanggal} onChange={(e) => setV({ ...v, tanggal: e.target.value })} />
    {k && k.dipakai > 0 && <div className="tiny muted" style={{ marginTop: 6 }}>Sudah dipakai {k.dipakai} pengajuan. Mengganti nama di sini tidak mengubah nama di pengajuan lama.</div>}
    <button className="btn" disabled={kirim} onClick={simpan}><Ikon n="check" />{k ? 'Simpan' : 'Tambah'}</button>
    {k && <button className="btn ghost" style={{ color: 'var(--danger)' }} onClick={hapus}><Ikon n="trash-2" />Hapus kompetisi</button>}
    <button className="btn ghost" onClick={tutupSheet}>Batal</button>
  </>);
}
