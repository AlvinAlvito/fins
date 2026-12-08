'use client';
/* Panel analisis di atas daftar Pengajuan Dana / Refund / Cashback:
   angka ringkasan, tren masuk vs dicairkan, sebaran status, rincian per kelompok,
   plus ekspor Excel (dibuat server) dan PDF (laporan A4 lewat dialog cetak → "Simpan sebagai PDF"). */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAplikasi } from './Aplikasi';
import { Ikon } from './Ikon';
import { api } from '@/lib/klien/api';
import { angka, pad, rupiah, todayStr } from '@/lib/klien/format';

export type JenisLap = 'dana' | 'refund' | 'cashback' | 'semua';
type Tren = { kunci: string; label: string; labelPanjang: string; n: number; masuk: number; dicairkan: number };
type Kelompok = { nama: string; n: number; nominal: number; ekstra?: number };
type Lap = {
  jenis: JenisLap; nama: string; periode: { dari: string; sampai: string; label: string }; harian: boolean;
  ringkasan: { jumlah: number; masuk: number; dicairkan: { n: number; nominal: number }; antrean: { n: number; nominal: number };
    gugur: { n: number; nominal: number; ditolak: number }; rataHari: number | null; peserta?: number; lpj?: { n: number; nominal: number } };
  tren: Tren[]; status: { status: string; label: string; n: number; nominal: number }[];
  rincian: { kunci: string; judul: string; satuan?: string; baris: Kelompok[] }[];
  daftar?: Record<string, any>[]; daftarTerpotong?: boolean; dibuat: string;
};

const PERIODE: [string, string][] = [['bulan', 'Bulan ini'], ['bulan_lalu', 'Bulan lalu'], ['3b', '3 bulan terakhir'], ['6b', '6 bulan terakhir'],
  ['tahun', 'Tahun ini'], ['12b', '12 bulan terakhir'], ['semua', 'Semua data'], ['kustom', 'Pilih tanggal…']];
const awalBulan = (mundur: number) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - mundur); return todayStr(d); };
function rentang(k: string, kustom: { dari: string; sampai: string }) {
  const kini = todayStr();
  if (k === 'bulan_lalu') { const d = new Date(); d.setDate(0); return { dari: awalBulan(1), sampai: todayStr(d) }; }
  if (k === '3b') return { dari: awalBulan(2), sampai: kini };
  if (k === '6b') return { dari: awalBulan(5), sampai: kini };
  if (k === '12b') return { dari: awalBulan(11), sampai: kini };
  if (k === 'tahun') return { dari: kini.slice(0, 4) + '-01-01', sampai: kini };
  if (k === 'semua') return { dari: '', sampai: '' };
  if (k === 'kustom') return kustom;
  return { dari: awalBulan(0), sampai: kini };
}
const SIMPAN = 'fins.analisis';
const bacaSimpan = (): { periode?: string; tutup?: boolean } => { try { return JSON.parse(localStorage.getItem(SIMPAN) || '{}'); } catch { return {}; } };
const tulisSimpan = (x: object) => { try { localStorage.setItem(SIMPAN, JSON.stringify({ ...bacaSimpan(), ...x })); } catch { /* */ } };

/* Rp singkat untuk sumbu: 150 rb · 12,5 jt · 1,2 M */
export function rpSingkat(n: number) {
  const a = Math.abs(n), f = (x: number, s: string) => (Math.round(x * 10) / 10).toString().replace('.', ',') + ' ' + s;
  return a >= 1e9 ? f(n / 1e9, 'M') : a >= 1e6 ? f(n / 1e6, 'jt') : a >= 1e3 ? f(n / 1e3, 'rb') : String(Math.round(n));
}
const persen = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
function skala(maks: number) {
  if (!(maks > 0)) return { atas: 4, tick: [0, 1, 2, 3, 4] };
  const kasar = maks / 4, p = 10 ** Math.floor(Math.log10(kasar)), m = kasar / p;
  const step = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
  const atas = Math.ceil(maks / step) * step, tick: number[] = [];
  for (let v = 0; v <= atas + step / 2; v += step) tick.push(v);
  return { atas, tick };
}
/* batang dengan ujung data membulat 4px, menempel ke garis dasar */
const batang = (x: number, y: number, w: number, h: number, r = 4) => {
  if (h <= 0 || w <= 0) return '';
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};
function useLebar<T extends HTMLElement>() {
  const ref = useRef<T>(null), [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/* ---------- grafik tren: masuk vs dicairkan (satu sumbu rupiah) ---------- */
function GrafikTren({ data, lebarTetap, tinggi = 290 }: { data: Tren[]; lebarTetap?: number; tinggi?: number }) {
  const [ref, lebarUkur] = useLebar<HTMLDivElement>();
  const [aktif, setAktif] = useState<number | null>(null);
  const W = lebarTetap ?? lebarUkur, kiri = 58, kanan = 8, atas = 10, bawah = 26;
  const pw = Math.max(0, W - kiri - kanan), ph = tinggi - atas - bawah, n = data.length;
  const { atas: maks, tick } = skala(Math.max(...data.map((d) => Math.max(d.masuk, d.dicairkan)), 0));
  const y = (v: number) => atas + ph - (v / maks) * ph;
  const band = n ? pw / n : 0, modeBatang = n <= 31;
  const lompat = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(pw / 52))));
  const grup = Math.min(44, band * 0.72), bw = Math.max(1, (grup - 2) / 2);
  const cx = (k: number) => kiri + band * k + band / 2;
  const garis = (f: (t: Tren) => number) => data.map((t, k) => `${k ? 'L' : 'M'}${cx(k).toFixed(1)},${y(f(t)).toFixed(1)}`).join('');
  const t = aktif != null ? data[aktif] : null;
  return (
    <div ref={ref} className="lap-grafik" style={lebarTetap ? { width: lebarTetap } : undefined} onMouseLeave={() => setAktif(null)}>
      {W > 0 && <svg width={W} height={tinggi} role="img" aria-label="Tren nominal pengajuan masuk dan dicairkan">
        {tick.map((v) => <g key={v}><line x1={kiri} x2={W - kanan} y1={y(v)} y2={y(v)} className={v ? 'lap-grid' : 'lap-dasar'} />
          <text x={kiri - 8} y={y(v) + 4} textAnchor="end" className="lap-sumbu">{rpSingkat(v)}</text></g>)}
        {data.map((d, k) => k % lompat === 0
          ? <text key={d.kunci} x={cx(k)} y={tinggi - 8} textAnchor="middle" className="lap-sumbu">{d.label}</text> : null)}
        {aktif != null && <rect x={kiri + band * aktif} y={atas} width={band} height={ph} className="lap-sorot" />}
        {modeBatang ? data.map((d, k) => {
          const x0 = cx(k) - grup / 2;
          return <g key={d.kunci}>
            <path d={batang(x0, y(d.masuk), bw, y(0) - y(d.masuk))} className="lap-s1" />
            <path d={batang(x0 + bw + 2, y(d.dicairkan), bw, y(0) - y(d.dicairkan))} className="lap-s2" />
          </g>;
        }) : <>
          <path d={garis((d) => d.masuk)} className="lap-garis lap-g1" />
          <path d={garis((d) => d.dicairkan)} className="lap-garis lap-g2" />
          {aktif != null && <>
            <line x1={cx(aktif)} x2={cx(aktif)} y1={atas} y2={atas + ph} className="lap-silang" />
            <circle cx={cx(aktif)} cy={y(data[aktif].masuk)} r={4.5} className="lap-titik lap-s1" />
            <circle cx={cx(aktif)} cy={y(data[aktif].dicairkan)} r={4.5} className="lap-titik lap-s2" />
          </>}
        </>}
        {data.map((d, k) => <rect key={d.kunci} x={kiri + band * k} y={atas} width={band} height={ph + bawah} fill="transparent"
          onMouseEnter={() => setAktif(k)} onClick={() => setAktif(k)} />)}
      </svg>}
      {t && aktif != null && <div className="lap-tip" style={{ left: Math.min(Math.max(cx(aktif), 90), W - 90), top: 4 }}>
        <b>{t.labelPanjang}</b>
        <div><span className="lap-sw lap-s1" />Masuk <b>{rupiah(t.masuk)}</b></div>
        <div><span className="lap-sw lap-s2" />Dicairkan <b>{rupiah(t.dicairkan)}</b></div>
        <div className="muted">{t.n} pengajuan</div>
      </div>}
    </div>
  );
}

/* ---------- batang mendatar: label · batang · nilai (nilai selalu tertulis) ---------- */
function BatangDatar({ baris, ukur, nilai, sebaris }: { baris: { nama: string; ket?: string }[]; ukur: number[]; nilai: string[]; sebaris?: boolean }) {
  const maks = Math.max(...ukur, 0);
  if (!baris.length) return <div className="lap-kosong">Belum ada data</div>;
  return <div className="lap-hbar">{baris.map((b, k) => (
    <div key={b.nama + k} className="lap-hbar-b" title={`${b.nama}: ${nilai[k]}${b.ket ? ' · ' + b.ket : ''}`}>
      <div className="lap-hbar-l"><span>{b.nama}</span>{sebaris && b.ket && <small>{b.ket}</small>}<b>{nilai[k]}</b></div>
      <div className="lap-hbar-t"><i style={{ width: maks ? Math.max(ukur[k] > 0 ? 1.5 : 0, (ukur[k] / maks) * 100) + '%' : 0 }} /></div>
      {!sebaris && b.ket && <small>{b.ket}</small>}
    </div>))}</div>;
}

function KotakAngka({ L }: { L: Lap }) {
  const R = L.ringkasan;
  const kotak: { k: string; v: string; s: string; ic: string; c?: string }[] = [
    { k: 'Pengajuan masuk', v: rupiah(R.masuk), s: `${angka(R.jumlah)} pengajuan`, ic: 'inbox' },
    { k: 'Sudah dicairkan', v: rupiah(R.dicairkan.nominal), s: `${angka(R.dicairkan.n)} pengajuan · ${persen(R.dicairkan.n, R.jumlah)}% dari masuk`, ic: 'circle-check', c: 'c-green' },
    { k: 'Antrean belum cair', v: rupiah(R.antrean.nominal), s: `${angka(R.antrean.n)} pengajuan menunggu`, ic: 'hourglass', c: 'c-amber' },
    { k: 'Ditolak / dibatalkan', v: `${angka(R.gugur.n)} pengajuan`, s: `${rupiah(R.gugur.nominal)} · ${R.gugur.ditolak} ditolak`, ic: 'circle-x', c: 'c-red' },
    { k: 'Rata-rata cair', v: R.rataHari == null ? '—' : `${String(R.rataHari).replace('.', ',')} hari`, s: 'dari tanggal masuk ke transfer', ic: 'timer', c: 'c-cyan' },
  ];
  if (R.lpj) kotak.push({ k: 'Menunggu LPJ', v: `${angka(R.lpj.n)} pengajuan`, s: `${rupiah(R.lpj.nominal)} sudah cair`, ic: 'file-clock', c: 'c-gray' });
  if (R.peserta != null) kotak.push({ k: 'Peserta dapat cashback', v: angka(R.peserta), s: 'dari pengajuan yang sah', ic: 'users', c: 'c-gray' });
  return <div className="lap-kpi">{kotak.map((x) => (
    <div key={x.k} className={'lap-kpi-i ' + (x.c ?? '')} title={`${x.k}: ${x.v} · ${x.s}`}>
      <div className="lap-kpi-k"><span className="lap-kpi-ic"><Ikon n={x.ic} /></span>{x.k}</div><div className="lap-kpi-v">{x.v}</div><div className="lap-kpi-s">{x.s}</div></div>))}</div>;
}

const nilaiKelompok = (b: Kelompok) => rupiah(b.nominal);
const ketKelompok = (b: Kelompok, satuan?: string) => `${angka(b.n)} pengajuan${satuan && b.ekstra != null ? ` · ${angka(b.ekstra)} ${satuan}` : ''}`;

export function AnalisisPengajuan({ jenis }: { jenis: JenisLap }) {
  const { galat, toast } = useAplikasi();
  const [periode, setPeriode] = useState('bulan'), [kustom, setKustom] = useState({ dari: awalBulan(0), sampai: todayStr() });
  const [tutup, setTutup] = useState(false), [siap, setSiap] = useState(false);
  const [L, setL] = useState<Lap | null>(null), [memuat, setMemuat] = useState(false), [tabel, setTabel] = useState(false);
  const [ekspor, setEkspor] = useState<'' | 'excel' | 'pdf'>(''), [cetak, setCetak] = useState<Lap | null>(null);
  const urut = useRef(0);
  useEffect(() => { const x = bacaSimpan(); if (x.periode && PERIODE.some(([k]) => k === x.periode) && x.periode !== 'kustom') setPeriode(x.periode); setTutup(!!x.tutup); setSiap(true); }, []);
  const r = rentang(periode, kustom);
  const muat = useCallback(() => {
    const n = ++urut.current; setMemuat(true);
    api<Lap>('lap_pengajuan', { jenis, dari: r.dari, sampai: r.sampai }, true)
      .then((x) => { if (n === urut.current) setL(x); }).catch(galat).finally(() => { if (n === urut.current) setMemuat(false); });
  }, [jenis, r.dari, r.sampai, galat]);
  useEffect(() => { if (siap && !tutup) muat(); }, [siap, tutup, muat]);
  const pilihPeriode = (k: string) => { setPeriode(k); if (k !== 'kustom') tulisSimpan({ periode: k }); };
  const aturTutup = () => { const v = !tutup; setTutup(v); tulisSimpan({ tutup: v }); };

  const unduhExcel = async () => {
    setEkspor('excel');
    try {
      const res = await fetch('/api/lap_excel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ jenis, dari: r.dari, sampai: r.sampai }) });
      if (!res.ok) { let m = 'Gagal membuat file Excel'; try { m = (await res.json()).error || m; } catch { /* */ } throw new Error(m); }
      const b = await res.blob(), cd = res.headers.get('Content-Disposition') ?? '';
      const nama = decodeURIComponent(cd.match(/filename\*=UTF-8''([^;]+)/)?.[1] ?? 'laporan.xlsx');
      const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = nama; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('Excel diunduh: ' + nama);
    } catch (e) { galat(e); } finally { setEkspor(''); }
  };
  const buatPdf = async () => {
    setEkspor('pdf');
    try { setCetak(await api<Lap>('lap_pengajuan', { jenis, dari: r.dari, sampai: r.sampai, daftar: 1 })); } catch (e) { galat(e); setEkspor(''); }
  };
  /* laporan cetak dipasang, tunggu logo termuat, lalu buka dialog cetak (pilih "Simpan sebagai PDF") */
  useEffect(() => {
    if (!cetak) return;
    const judulLama = document.title;
    document.title = `Laporan ${cetak.nama} - ${cetak.periode.label}`;
    document.body.classList.add('cetak-lap');
    let jalan = true;
    const selesai = () => { if (!jalan) return; jalan = false; document.body.classList.remove('cetak-lap'); document.title = judulLama; setCetak(null); setEkspor(''); };
    window.addEventListener('afterprint', selesai);
    const logo = document.querySelector<HTMLImageElement>('.lap-cetak img');
    const cetakSekarang = () => { if (jalan) { window.print(); setTimeout(selesai, 400); } };
    const t = setTimeout(() => (logo && !logo.complete ? logo.addEventListener('load', cetakSekarang, { once: true }) : cetakSekarang()), 250);
    return () => { clearTimeout(t); window.removeEventListener('afterprint', selesai); document.body.classList.remove('cetak-lap'); document.title = judulLama; };
  }, [cetak]);

  const totalTren = L ? L.tren.reduce((a, t) => ({ n: a.n + t.n, masuk: a.masuk + t.masuk, dicairkan: a.dicairkan + t.dicairkan }), { n: 0, masuk: 0, dicairkan: 0 }) : null;
  return (<section className="card lap">
    <div className="lap-kepala">
      <div style={{ minWidth: 0 }}>
        <h3><Ikon n="chart-column" />Analisis {L?.nama ?? ({ dana: 'Pengajuan Dana', refund: 'Pengajuan Refund', cashback: 'Pengajuan Cashback', semua: 'Semua Pengajuan' } as Record<JenisLap, string>)[jenis]}{memuat && <span className="spin" />}</h3>
        {!tutup && <div className="tiny muted">{L ? L.periode.label : 'Memuat…'} · berdasarkan tanggal pengajuan masuk</div>}
      </div>
      <div className="lap-alat">
        {!tutup && <>
          <select value={periode} onChange={(e) => pilihPeriode(e.target.value)} aria-label="Periode analisis">{PERIODE.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
          {periode === 'kustom' && <span className="lap-tgl">
            <input type="date" value={kustom.dari} max={kustom.sampai || undefined} onChange={(e) => e.target.value && setKustom((x) => ({ ...x, dari: e.target.value }))} aria-label="Dari tanggal" />
            <span>–</span>
            <input type="date" value={kustom.sampai} min={kustom.dari || undefined} onChange={(e) => e.target.value && setKustom((x) => ({ ...x, sampai: e.target.value }))} aria-label="Sampai tanggal" />
          </span>}
          <button type="button" className="btn ghost sm auto" onClick={unduhExcel} disabled={!!ekspor || !L} title="Unduh laporan Excel (ringkasan, tren, rincian, daftar)">
            {ekspor === 'excel' ? <span className="spin" /> : <Ikon n="file-spreadsheet" />}Excel</button>
          <button type="button" className="btn ghost sm auto" onClick={buatPdf} disabled={!!ekspor || !L} title="Laporan PDF siap kirim ke atasan (pilih “Simpan sebagai PDF”)">
            {ekspor === 'pdf' ? <span className="spin" /> : <Ikon n="file-down" />}PDF</button>
        </>}
        <button type="button" className="btn ghost sm auto lap-lipat" onClick={aturTutup} aria-expanded={!tutup} title={tutup ? 'Tampilkan analisis' : 'Sembunyikan analisis'}>
          <Ikon n={tutup ? 'chevron-down' : 'chevron-up'} />{tutup ? 'Tampilkan' : 'Sembunyikan'}</button>
      </div>
    </div>
    {!tutup && (!L ? <div className="skel" style={{ height: 260, marginTop: 12 }} /> : <>
      <KotakAngka L={L} />
      <div className="lap-baris">
        <div className="lap-panel lap-lebar">
          <div className="lap-panel-k">
            <b>Tren {L.harian ? 'harian' : 'bulanan'}: masuk vs dicairkan</b>
            <div className="lap-legenda"><span><i className="lap-sw lap-s1" />Masuk</span><span><i className="lap-sw lap-s2" />Dicairkan</span>
              <button type="button" className="lap-tog" onClick={() => setTabel(!tabel)}>{tabel ? 'Grafik' : 'Tabel'}</button></div>
          </div>
          {!L.tren.length ? <div className="lap-kosong">Belum ada pengajuan pada periode ini</div> : tabel
            ? <div className="tblwrap lap-tabel"><table><thead><tr><th>{L.harian ? 'Tanggal' : 'Bulan'}</th><th style={{ textAlign: 'right' }}>Pengajuan</th><th style={{ textAlign: 'right' }}>Masuk</th><th style={{ textAlign: 'right' }}>Dicairkan</th></tr></thead>
              <tbody>{L.tren.map((t) => <tr key={t.kunci}><td>{t.labelPanjang}</td><td className="ang">{t.n}</td><td className="ang">{rupiah(t.masuk)}</td><td className="ang">{rupiah(t.dicairkan)}</td></tr>)}
                {totalTren && <tr className="lap-total"><td>Total</td><td className="ang">{totalTren.n}</td><td className="ang">{rupiah(totalTren.masuk)}</td><td className="ang">{rupiah(totalTren.dicairkan)}</td></tr>}</tbody></table></div>
            : <GrafikTren data={L.tren} />}
        </div>
        <div className="lap-panel">
          <div className="lap-panel-k"><b>Sebaran status</b><span className="tiny muted">jumlah pengajuan</span></div>
          <BatangDatar baris={L.status.map((x) => ({ nama: x.label, ket: rupiah(x.nominal) }))} ukur={L.status.map((x) => x.n)} nilai={L.status.map((x) => angka(x.n))} sebaris />
        </div>
      </div>
      <div className="lap-rinci">{L.rincian.map((g) => (
        <div key={g.kunci} className="lap-panel">
          <div className="lap-panel-k"><b>{g.judul}</b><span className="tiny muted">nominal</span></div>
          <BatangDatar baris={g.baris.map((b) => ({ nama: b.nama, ket: ketKelompok(b, g.satuan) }))} ukur={g.baris.map((b) => b.nominal)} nilai={g.baris.map(nilaiKelompok)} />
        </div>))}</div>
      <div className="tiny muted lap-catatan">Rincian per kelompok tidak menghitung pengajuan yang ditolak / dibatalkan. Ekspor memakai periode yang sedang dipilih.</div>
    </>)}
    {cetak && createPortal(<LaporanCetak L={cetak} />, document.body)}
  </section>);
}

/* ---------------- laporan A4 untuk PDF ---------------- */
const MAKS_CETAK = 500;
const tglSingkat = (v: unknown) => { const s = v ? String(v).slice(0, 10) : ''; if (!s) return '—'; const [y, b, d] = s.split('-'); return `${d}/${b}/${y}`; };
function LaporanCetak({ L }: { L: Lap }) {
  const { me } = useAplikasi();
  const R = L.ringkasan, d = L.daftar ?? [];
  const [w, j] = [L.dibuat.slice(0, 10).split('-'), L.dibuat.slice(11, 16)];
  return (<div className="lap-cetak">
    <div className="lap-c-kepala">
      <img src="/logo-posi.png" alt="POSI" />
      <div style={{ flex: 1 }}><div className="lap-c-judul">Laporan {L.nama}</div><div className="lap-c-sub">Yayasan Pendidikan POSI · Finance (FINS)</div></div>
      <div className="lap-c-tgl">Periode<br /><b>{L.periode.label}</b><br />Dibuat {w[2]}/{w[1]}/{w[0]} {j} WIB{me ? <><br />oleh {me.nama}</> : null}</div>
    </div>
    <h4>Ringkasan</h4>
    <table className="lap-c-tbl"><thead><tr><th>Keterangan</th><th className="ang">Jumlah</th><th className="ang">Nominal</th><th className="ang">% dari masuk</th></tr></thead><tbody>
      <tr><td>Pengajuan masuk</td><td className="ang">{angka(R.jumlah)}</td><td className="ang">{rupiah(R.masuk)}</td><td className="ang">{R.jumlah ? '100%' : '—'}</td></tr>
      <tr><td>Sudah dicairkan</td><td className="ang">{angka(R.dicairkan.n)}</td><td className="ang">{rupiah(R.dicairkan.nominal)}</td><td className="ang">{persen(R.dicairkan.n, R.jumlah)}%</td></tr>
      <tr><td>Antrean (belum dicairkan)</td><td className="ang">{angka(R.antrean.n)}</td><td className="ang">{rupiah(R.antrean.nominal)}</td><td className="ang">{persen(R.antrean.n, R.jumlah)}%</td></tr>
      <tr><td>Ditolak / dibatalkan</td><td className="ang">{angka(R.gugur.n)}</td><td className="ang">{rupiah(R.gugur.nominal)}</td><td className="ang">{persen(R.gugur.n, R.jumlah)}%</td></tr>
      {R.lpj && <tr><td>Sudah cair, menunggu LPJ</td><td className="ang">{angka(R.lpj.n)}</td><td className="ang">{rupiah(R.lpj.nominal)}</td><td className="ang">{persen(R.lpj.n, R.jumlah)}%</td></tr>}
    </tbody></table>
    <div className="lap-c-cat">Rata-rata waktu dari pengajuan masuk sampai dicairkan: <b>{R.rataHari == null ? '—' : String(R.rataHari).replace('.', ',') + ' hari'}</b>
      {R.peserta != null && <> · Total peserta penerima cashback: <b>{angka(R.peserta)}</b></>}</div>

    {L.tren.length > 0 && <div className="lap-c-blok">
      <h4>Tren {L.harian ? 'harian' : 'bulanan'}: masuk vs dicairkan</h4>
      <div className="lap-legenda"><span><i className="lap-sw lap-s1" />Masuk</span><span><i className="lap-sw lap-s2" />Dicairkan</span></div>
      <GrafikTren data={L.tren} lebarTetap={700} tinggi={210} />
    </div>}

    <div className="lap-c-dua">
      <div className="lap-c-blok"><h4>Sebaran status</h4>
        <table className="lap-c-tbl"><thead><tr><th>Status</th><th className="ang">Jumlah</th><th className="ang">Nominal</th></tr></thead>
          <tbody>{L.status.map((x) => <tr key={x.status}><td>{x.label}</td><td className="ang">{x.n}</td><td className="ang">{rupiah(x.nominal)}</td></tr>)}</tbody></table></div>
      {L.rincian.map((g) => <div key={g.kunci} className="lap-c-blok"><h4>{g.judul}</h4>
        <table className="lap-c-tbl"><thead><tr><th>{g.judul.replace(/^Per /, '').replace(/^./, (c) => c.toUpperCase())}</th><th className="ang">Jumlah</th>{g.satuan && <th className="ang">Peserta</th>}<th className="ang">Nominal</th></tr></thead>
          <tbody>{g.baris.length ? g.baris.map((b) => <tr key={b.nama}><td>{b.nama}</td><td className="ang">{b.n}</td>{g.satuan && <td className="ang">{angka(b.ekstra ?? 0)}</td>}<td className="ang">{rupiah(b.nominal)}</td></tr>)
            : <tr><td colSpan={4} className="muted">Belum ada data</td></tr>}</tbody></table></div>)}
    </div>
    <div className="lap-c-cat">Rincian per kelompok tidak menghitung pengajuan yang ditolak / dibatalkan.</div>

    <div className="lap-c-daftar">
      <h4>Daftar pengajuan ({angka(d.length)}{L.daftarTerpotong ? '+' : ''})</h4>
      {/* format pembukuan Finance: tanggal · kategori · perihal · jumlah · PIC · status (sama dengan sheet utama Excel) */}
      <table className="lap-c-tbl kecil lap-c-buku"><colgroup><col style={{ width: '4%' }} /><col style={{ width: '9%' }} /><col style={{ width: '18%' }} /><col style={{ width: '35%' }} />
        <col style={{ width: '15%' }} /><col style={{ width: '7%' }} /><col style={{ width: '12%' }} /></colgroup>
        <thead><tr><th>No</th><th>Tanggal</th><th>Kategori</th><th>Perihal</th><th className="ang">Jumlah</th><th>PIC</th><th>Status</th></tr></thead>
        <tbody>{d.slice(0, MAKS_CETAK).map((x, k) => <tr key={x.jenis + x.nomor}>
          <td>{k + 1}</td><td>{tglSingkat(x.tanggal)}</td><td className={'lap-c-kat ' + x.jenis}>{x.kategori}<div className="muted">{x.nomor}</div></td>
          <td>{x.perihal}</td><td className="ang">{rupiah(Number(x.jumlah))}</td><td>{x.pic || '—'}</td><td>{x.statusLabel}</td></tr>)}
          {!d.length && <tr><td colSpan={7} className="muted">Tidak ada pengajuan pada periode ini</td></tr>}
          {d.length > 0 && <tr className="lap-c-total"><td colSpan={4}>TOTAL ({angka(Math.min(d.length, MAKS_CETAK))} pengajuan)</td>
            <td className="ang">{rupiah(d.slice(0, MAKS_CETAK).reduce((a, x) => a + Number(x.jumlah), 0))}</td><td colSpan={2} /></tr>}</tbody></table>
      <div className="lap-c-cat">Jumlah = nominal dicairkan bila sudah cair, selain itu nominal yang diajukan.</div>
      {d.length > MAKS_CETAK && <div className="lap-c-cat">Ditampilkan {MAKS_CETAK} pengajuan pertama dari {angka(d.length)}{L.daftarTerpotong ? '+' : ''}. Daftar lengkap ada di ekspor Excel.</div>}
    </div>
    <div className="lap-c-kaki">FINS · Yayasan Pendidikan POSI · {pad(Number(w[2]))}/{w[1]}/{w[0]}</div>
  </div>);
}
