'use client';
/* Tagihan Masuk: daftar pembayaran yang ditunggu (mis. pendaftaran kompetisi), diimpor dari Excel,
   lalu dicocokkan otomatis dengan mutasi uang masuk (nominal sama, tanggal ±7 hari). */
import { useCallback, useEffect, useRef, useState } from 'react';
import { bisaKelola, useAplikasi } from '@/components/Aplikasi';
import { Ikon } from '@/components/Ikon';
import { api } from '@/lib/klien/api';
import { rupiah, tglPendek } from '@/lib/klien/format';
import { bacaBerkas, tglJam } from '@/lib/klien/fins';

type Tag = { id: number; kelompok: string; nama: string; keterangan: string; nominal: number; tanggal: string | null; status: 'belum' | 'lunas' | 'batal'; mutasi: { waktu: string; keterangan: string } | null };
type Data = { item: Tag[]; kelompok: { nama: string; n: number; lunas: number; masuk: number }[] };

export default function Tagihan() {
  const { me, galat, toast, bukaSheet, yakin } = useAplikasi();
  const [f, setF] = useState({ status: 'belum', kelompok: '', cari: '' });
  const [d, setD] = useState<Data | null>(null);
  const tunda = useRef<ReturnType<typeof setTimeout>>(undefined);
  const urut = useRef(0);
  const muat = useCallback(() => { const n = ++urut.current; return api<Data>('tagihan_daftar', f, true).then((x) => { if (n === urut.current) setD(x); }).catch(galat); }, [f, galat]);
  useEffect(() => { clearTimeout(tunda.current); tunda.current = setTimeout(muat, f.cari ? 300 : 0); return () => clearTimeout(tunda.current); }, [muat, f.cari]);
  const kelola = bisaKelola(me);
  const batal = async (t: Tag) => {
    if (!(await yakin(`Batalkan tagihan ${t.nama}?`, 'Tagihan tidak lagi dicocokkan dengan mutasi.', { ya: 'Batalkan' }))) return;
    api<{ pesan: string }>('tagihan_batal', { id: t.id }).then((r) => { toast(r.pesan); muat(); }).catch(galat);
  };
  return (<>
    <div className="card fins-kepala"><div><h3 style={{ margin: 0 }}><Ikon n="receipt" />Tagihan masuk</h3>
      <div className="tiny muted">Impor daftar pembayaran yang ditunggu (mis. rekap pendaftaran kompetisi) dari Excel: kolom <b>Nama</b>, <b>Nominal</b>, (Tanggal), (Keterangan).
        Setiap ada mutasi masuk dengan nominal sama di sekitar tanggalnya, tagihan otomatis ditandai lunas.</div></div>
      {kelola && <button className="btn sm auto" onClick={() => bukaSheet(<FormImpor selesai={muat} />)}><Ikon n="upload" />Impor Excel</button>}
    </div>
    {d && d.kelompok.length > 0 && <div className="fins-rek">{d.kelompok.map((k) => (
      <button key={k.nama} type="button" className={'card fins-rek-item' + (f.kelompok === k.nama ? ' on' : '')} onClick={() => setF({ ...f, kelompok: f.kelompok === k.nama ? '' : k.nama })}>
        <b>{k.nama}</b><div className="fins-saldo">{k.lunas}/{k.n} lunas</div><div className="tiny muted">Masuk {rupiah(k.masuk)}</div>
        <div className="bar" style={{ marginTop: 6 }}><i style={{ width: (k.lunas / Math.max(1, k.n)) * 100 + '%' }} /></div></button>))}</div>}
    <div className="seg fins-tab">{([['belum', 'Belum dibayar'], ['lunas', 'Lunas'], ['batal', 'Dibatalkan'], ['', 'Semua']] as const).map(([k, t]) =>
      <button key={k} className={f.status === k ? 'on' : ''} onClick={() => setF({ ...f, status: k })}>{t}</button>)}</div>
    <div className="card">
      <div className="fins-filter"><input placeholder="Cari nama / keterangan…" value={f.cari} onChange={(e) => setF({ ...f, cari: e.target.value })} /></div>
      {!d ? <div className="skel" style={{ height: 160 }} /> : !d.item.length ? <div className="empty"><Ikon n="receipt" />Tidak ada tagihan pada filter ini.</div> : (
        <div className="tblwrap"><table><thead><tr><th>Nama</th><th>Kelompok</th><th style={{ textAlign: 'right' }}>Nominal</th><th>Tanggal</th><th>Status</th><th /></tr></thead><tbody>
          {d.item.map((t) => <tr key={t.id}>
            <td><b>{t.nama}</b>{t.keterangan && <div className="tiny muted">{t.keterangan}</div>}</td><td>{t.kelompok}</td>
            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{rupiah(t.nominal)}</td><td style={{ whiteSpace: 'nowrap' }}>{t.tanggal ? tglPendek(t.tanggal) : '—'}</td>
            <td>{t.status === 'lunas' ? <><span className="badge b-green">Lunas</span>{t.mutasi && <div className="tiny muted">{tglJam(t.mutasi.waktu)}</div>}</> : t.status === 'batal' ? <span className="badge b-gray">Batal</span> : <span className="badge b-amber">Belum</span>}</td>
            <td style={{ width: 1 }}>{kelola && t.status === 'belum' && <button className="btn ghost sm auto" onClick={() => batal(t)} title="Batalkan"><Ikon n="x" /></button>}</td>
          </tr>)}
        </tbody></table></div>)}
    </div>
  </>);
}

function FormImpor({ selesai }: { selesai: () => void }) {
  const { tutupSheet, toast, galat } = useAplikasi();
  const [kelompok, setKelompok] = useState(''), [file, setFile] = useState<File | null>(null), [kirim, setKirim] = useState(false);
  const impor = async () => {
    if (!file) { toast('Pilih file Excel', true); return; }
    setKirim(true);
    try { const r = await api<{ pesan: string }>('tagihan_impor', { kelompok, berkas: await bacaBerkas(file) }); toast(r.pesan); tutupSheet(); selesai(); }
    catch (e) { galat(e); setKirim(false); }
  };
  return (<>
    <h3><Ikon n="upload" />Impor tagihan dari Excel</h3>
    <label style={{ marginTop: 0 }}>Nama kelompok *</label><input value={kelompok} onChange={(e) => setKelompok(e.target.value)} placeholder="mis. JSO Sumut 2026" />
    <label>File Excel / CSV *</label><input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
    <div className="tiny muted" style={{ marginTop: 6 }}>Baris pertama berisi judul kolom. Wajib: <b>Nama</b> (atau Sekolah/Pendaftar) dan <b>Nominal</b> (atau Jumlah/Biaya). Opsional: Tanggal, Keterangan.</div>
    <div className="note" style={{ marginTop: 10 }}>Tips: agar pencocokan 100% tepat, minta pendaftar mentransfer dengan <b>kode unik</b> (mis. Rp120.037, bukan Rp120.000) sehingga setiap nominal berbeda.</div>
    <button className="btn" style={{ marginTop: 12 }} disabled={kirim} onClick={impor}>{kirim ? <><span className="spin" /> Mengimpor…</> : <><Ikon n="check" />Impor</>}</button>
  </>);
}
