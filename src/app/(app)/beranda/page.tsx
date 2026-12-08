'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAplikasi } from '@/components/Aplikasi';
import { Ikon } from '@/components/Ikon';
import { api } from '@/lib/klien/api';
import { rupiah, tglPendek } from '@/lib/klien/format';
import { WARNA_STATUS } from '@/lib/klien/fins';
import { AnalisisPengajuan } from '@/components/Analisis';

type Data = { status: Record<string, { n: number; total: number }>; label: Record<string, string>; bulanIni: { keluar: number; masuk: number; cair: number };
  rekening: { id: number; nama: string; jenis: string; nomor: string; saldo: number; saldoBank: number | null; mutasiBaru: number }[];
  divisi: { divisi: string; n: number; cair: number }[]; terbaru: { id: number; jenis: 'dana' | 'refund' | 'cashback'; nomor: string; pengaju: string; divisi: string; kebutuhan: string; total: number; status: string; statusLabel: string; waktu: string }[];
  lpjTelat: number; mutasiBaru: number; menunggu: Record<'dana' | 'refund' | 'cashback', { n: number; total: number; rinci: Record<string, number> }> };

export default function Beranda() {
  const { me, galat } = useAplikasi();
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => { api<Data>('beranda', {}, true).then(setD).catch(galat); }, [galat]);
  if (!d) return <div className="card"><div className="skel" style={{ height: 260 }} /></div>;
  const maksDiv = Math.max(1, ...d.divisi.map((x) => x.cair));
  // urutan tahap untuk rincian kecil di kartu
  const TAHAP: [string, string][] = [['verifikasi', 'verifikasi'], ['direktur', 'direktur'], ['pencairan', 'siap transfer'], ['revisi', 'revisi'], ['lpj_review', 'tinjau LPJ'], ['lpj', 'menunggu LPJ']];
  const KARTU: [keyof Data['menunggu'], string, string, string][] = [['dana', 'Menunggu Pengajuan Dana', 'hand-coins', '/pengajuan'], ['refund', 'Menunggu Refund', 'undo-2', '/refund'], ['cashback', 'Menunggu Cashback', 'banknote', '/cashback']];
  return (<>
    <div className="statgrid fins-stat fins-stat3">
      {KARTU.map(([j, judul, ic, href]) => { const m = d.menunggu[j]; const rinci = TAHAP.filter(([k]) => m.rinci[k]).map(([k, t]) => `${m.rinci[k]} ${t}`);
        return (<Link key={j} href={href} className="stat" style={{ textDecoration: 'none' }}>
          <span className="si"><Ikon n={ic} /></span><div className="k">{judul}</div><div className="v">{m.n}</div>
          <div className="tiny muted">{rupiah(m.total)}{rinci.length > 0 && <> · {rinci.join(' · ')}</>}</div></Link>); })}
    </div>
    <div className="card fins-sapa"><div><h3 style={{ margin: 0 }}>Halo, {me?.nama.split(' ')[0]}</h3>
      <div className="tiny muted">Ringkasan Pengajuan Dana, Refund, Cashback, kas &amp; bank. Pengajuan masuk dari HRIS dan langsung diproses Finance.</div></div></div>
    <AnalisisPengajuan jenis="semua" />
    {(d.lpjTelat > 0 || d.mutasiBaru > 0) && <div className="warn" style={{ margin: '0 0 12px' }}>
      {d.lpjTelat > 0 && <div><Ikon n="clock-alert" /> <b>{d.lpjTelat}</b> pengajuan belum membuat LPJ melewati batas waktu. <Link href="/pengajuan?status=lpj">Lihat</Link></div>}
      {d.mutasiBaru > 0 && <div><Ikon n="landmark" /> <b>{d.mutasiBaru}</b> mutasi bank belum dicocokkan. <Link href="/mutasi?status=baru">Tinjau</Link></div>}</div>}
    <div className="grid-2">
      <div>
        <div className="card"><h3><Ikon n="wallet" />Saldo rekening</h3>
          {!d.rekening.length ? <div className="empty">Belum ada rekening. <Link href="/kas">Tambah rekening</Link> (mis. Mandiri Operasional & Kas Kecil).</div>
            : d.rekening.map((r) => <div key={r.id} className="kv"><span><b>{r.nama}</b>{r.nomor && <span className="tiny muted"> · {r.nomor}</span>}
              {r.mutasiBaru > 0 && <span className="badge b-amber" style={{ marginLeft: 6 }}>{r.mutasiBaru} mutasi baru</span>}</span>
              <span style={{ textAlign: 'right' }}><b>{rupiah(r.saldo)}</b>{r.saldoBank != null && Math.abs(r.saldoBank - r.saldo) >= 1 && <div className="tiny muted">saldo bank {rupiah(r.saldoBank)}</div>}</span></div>)}
        </div>
        <div className="card"><h3><Ikon n="calendar" />Bulan ini</h3>
          <div className="kv"><span>Dicairkan (dana, refund, cashback)</span><b>{rupiah(d.bulanIni.cair)}</b></div>
          <div className="kv"><span>Total uang keluar</span><b>{rupiah(d.bulanIni.keluar)}</b></div>
          <div className="kv"><span>Total uang masuk</span><b>{rupiah(d.bulanIni.masuk)}</b></div>
        </div>
      </div>
      <div>
        <div className="card"><h3><Ikon n="chart-pie" />Pencairan per divisi (tahun ini)</h3>
          {!d.divisi.length ? <div className="empty">Belum ada pencairan.</div> : d.divisi.map((x) => (
            <div key={x.divisi} className="fins-bar"><span>{x.divisi}</span><div><i style={{ width: (x.cair / maksDiv) * 100 + '%' }} /></div><b>{rupiah(x.cair)}</b></div>))}
        </div>
        <div className="card"><h3><Ikon n="history" />Pengajuan terbaru</h3>
          {!d.terbaru.length ? <div className="empty">Belum ada pengajuan.</div> : d.terbaru.map((p) => (
            <Link key={p.jenis + p.id} href={(p.jenis === 'dana' ? '/pengajuan' : '/' + p.jenis) + '?id=' + p.id} className="kv" style={{ textDecoration: 'none', color: 'inherit' }}>
              <span style={{ minWidth: 0 }}><b>{p.kebutuhan}</b><div className="tiny muted"><span className={'badge ' + (p.jenis === 'dana' ? 'b-blue' : p.jenis === 'refund' ? 'b-amber' : 'b-green')} style={{ marginRight: 6 }}>
                {p.jenis === 'dana' ? 'Dana' : p.jenis === 'refund' ? 'Refund' : 'Cashback'}</span>{p.nomor} · {p.pengaju} · {tglPendek(p.waktu)}</div></span>
              <span style={{ textAlign: 'right' }}><b>{rupiah(p.total)}</b><div><span className={'badge ' + (WARNA_STATUS[p.status] ?? '')}>{p.statusLabel}</span></div></span></Link>))}
        </div>
      </div>
    </div>
  </>);
}
