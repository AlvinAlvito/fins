'use client';
/* Refund & Cashback (FINS): daftar per status + filter + halaman 30 baris, detail dengan verifikasi, persetujuan Direktur, dan transfer / serah tunai (bukti wajib). */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAplikasi } from './Aplikasi';
import { Ikon } from './Ikon';
import { AnalisisPengajuan } from './Analisis';
import { TombolHapus, TombolZip } from './AksiPengajuan';
import { isSuper } from './Aplikasi';
import { api } from '@/lib/klien/api';
import { rupiah, tglPendek, todayStr } from '@/lib/klien/format';
import { angkaDariTeks, cekLampiran, siapkanLampiran, tglJam, ukuranBerkas, WARNA_STATUS } from '@/lib/klien/fins';

type Jenis = 'refund' | 'cashback';
type Data = Record<string, any>;
const NAMA: Record<Jenis, string> = { refund: 'Pengajuan Refund', cashback: 'Pengajuan Cashback' };
const TAB: [string, string, string][] = [['aktif', 'Menunggu', 'clock'], ['pencairan', 'Siap transfer', 'send'], ['revisi', 'Revisi', 'pencil'],
  ['ditolak', 'Ditolak', 'circle-x'], ['selesai', 'Selesai', 'circle-check'], ['', 'Semua', 'layers']];
const MENUNGGU = ['verifikasi', 'direktur', 'pencairan', 'revisi'];
type Filter = { status: string; cari: string; divisi: string; kompetisi: string; mode: '' | 'hari' | 'bulan'; tanggal: string; bulan: string; halaman: number };
const AWAL: Filter = { status: 'aktif', cari: '', divisi: '', kompetisi: '', mode: '', tanggal: '', bulan: '', halaman: 1 };
const daftarHalaman = (kini: number, akhir: number): (number | '…')[] => {
  const s = new Set([1, akhir, kini - 2, kini - 1, kini, kini + 1, kini + 2].filter((n) => n >= 1 && n <= akhir));
  const l = [...s].sort((a, b) => a - b), h: (number | '…')[] = [];
  l.forEach((n, k) => { if (k && n - l[k - 1] > 1) h.push('…'); h.push(n); });
  return h;
};
const labelAksi = (a: string) => ({ masuk: 'Pengajuan masuk', kirim_ulang: 'Dikirim ulang setelah revisi', verifikasi_setuju: 'Diverifikasi Finance', verifikasi_revisi: 'Dikembalikan untuk revisi',
  verifikasi_tolak: 'Ditolak Finance', direktur_setuju: 'Disetujui Direktur', direktur_revisi: 'Dikembalikan Direktur', direktur_tolak: 'Ditolak Direktur', selesai: 'Selesai (bukti diunggah)',
  batal: 'Dibatalkan pengaju' } as Record<string, string>)[a] ?? a;

export function HalamanKlaim({ jenis }: { jenis: Jenis }) {
  const { me, galat, bukaSheet } = useAplikasi();
  const [f, setF] = useState<Filter>(AWAL);
  const [d, setD] = useState<Data | null>(null), [memuat, setMemuat] = useState(false);
  const tunda = useRef<ReturnType<typeof setTimeout>>(undefined), urut = useRef(0);
  const muat = useCallback(() => {
    const n = ++urut.current; setMemuat(true);
    return api<Data>('kl_daftar', { jenis, status: f.status, cari: f.cari.trim(), divisi: f.divisi, kompetisi: f.kompetisi, tanggal: f.mode === 'hari' ? f.tanggal : '',
      bulan: f.mode === 'bulan' ? f.bulan : '', halaman: f.halaman }, true)
      .then((x) => { if (n === urut.current) setD(x); }).catch(galat).finally(() => { if (n === urut.current) setMemuat(false); });
  }, [jenis, f, galat]);
  useEffect(() => { clearTimeout(tunda.current); tunda.current = setTimeout(muat, f.cari ? 300 : 0); return () => clearTimeout(tunda.current); }, [muat, f.cari]);
  const ubah = (x: Partial<Filter>) => setF((a) => ({ ...a, ...x, halaman: 1 }));
  const keHalaman = (h: number) => { setF((a) => ({ ...a, halaman: h })); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const buka = useCallback((id: number) => bukaSheet(<DetailKlaim id={id} segarkan={muat} />, { besar: true, saatTutup: muat }), [bukaSheet, muat]);
  const sudahUrl = useRef(false);
  useEffect(() => {
    if (sudahUrl.current) return; sudahUrl.current = true;
    const u = new URLSearchParams(window.location.search);
    if (u.get('status') !== null) setF((x) => ({ ...x, status: u.get('status') ?? '', halaman: 1 }));
    const id = Number(u.get('id')); if (id) buka(id);
  }, [buka]);
  const adaFilter = !!(f.cari || f.divisi || f.kompetisi || f.mode);
  const jml = (k: string) => (k === 'aktif' ? MENUNGGU.reduce((a, s) => a + (d?.hitung[s]?.n ?? 0), 0) : k ? d?.hitung[k]?.n ?? 0 : 0);
  const dari = d && d.jumlah ? (d.halaman - 1) * d.perHalaman + 1 : 0, sampai = d ? Math.min(d.jumlah, d.halaman * d.perHalaman) : 0;
  return (<>
    <AnalisisPengajuan jenis={jenis} />
    <div className="seg fins-tab">{TAB.map(([k, t, ic]) => <button key={k} className={f.status === k ? 'on' : ''} onClick={() => ubah({ status: k })}><Ikon n={ic} />{t}{jml(k) > 0 && <span className="fins-n">{jml(k)}</span>}</button>)}
      {!TAB.some(([k]) => k === f.status) && <button className="on" onClick={() => ubah({ status: 'aktif' })} title="Kembali ke Menunggu"><Ikon n="filter" />{d?.label[f.status] ?? f.status}<Ikon n="x" /></button>}</div>
    <div className="card">
      <div className="fins-filter fins-filter-pd">
        <div className="fins-cari"><Ikon n="search" /><input placeholder={jenis === 'refund' ? 'Cari nomor, pemohon, pengaju, kompetisi, no. WA…' : 'Cari nomor, sekolah, penerima, kota, kompetisi…'} value={f.cari} onChange={(e) => ubah({ cari: e.target.value })} />
          {f.cari && <button type="button" onClick={() => ubah({ cari: '' })} aria-label="Hapus pencarian"><Ikon n="x" /></button>}</div>
        <select value={f.kompetisi} onChange={(e) => ubah({ kompetisi: e.target.value })}><option value="">Semua kompetisi</option>{d?.kompetisi.map((x: string) => <option key={x}>{x}</option>)}</select>
        <select value={f.divisi} onChange={(e) => ubah({ divisi: e.target.value })}><option value="">Semua divisi</option>{d?.divisi.map((x: string) => <option key={x}>{x}</option>)}</select>
        <select value={f.mode} onChange={(e) => { const mode = e.target.value as Filter['mode']; ubah({ mode, tanggal: mode === 'hari' ? f.tanggal || todayStr() : f.tanggal, bulan: mode === 'bulan' ? f.bulan || todayStr().slice(0, 7) : f.bulan }); }}>
          <option value="">Semua tanggal</option><option value="hari">Per hari</option><option value="bulan">Per bulan</option></select>
        {f.mode === 'hari' && <input type="date" value={f.tanggal} max={todayStr()} onChange={(e) => ubah({ tanggal: e.target.value })} />}
        {f.mode === 'bulan' && <input type="month" value={f.bulan} onChange={(e) => ubah({ bulan: e.target.value })} />}
        {adaFilter && <button type="button" className="btn ghost sm auto" onClick={() => setF({ ...AWAL, status: f.status })}><Ikon n="undo-2" />Reset</button>}
        <TombolZip jenis={jenis} adaTanggal={!!f.mode} filter={{ status: f.status, cari: f.cari.trim(), divisi: f.divisi, kompetisi: f.kompetisi, tanggal: f.mode === 'hari' ? f.tanggal : '', bulan: f.mode === 'bulan' ? f.bulan : '' }} />
      </div>
      {d && <div className="fins-ringkas tiny muted">{d.jumlah ? <>Menampilkan <b>{dari}–{sampai}</b> dari <b>{d.jumlah}</b> pengajuan · total <b>{rupiah(d.totalNominal)}</b></> : null}{memuat && <span className="spin" />}</div>}
      {!d ? <div className="skel" style={{ height: 200, marginTop: 12 }} /> : !d.item.length ? <div className="empty"><Ikon n={jenis === 'refund' ? 'undo-2' : 'banknote'} />{f.status === 'aktif' && !adaFilter ? `Tidak ada ${NAMA[jenis].toLowerCase()} yang menunggu.` : 'Tidak ada pengajuan pada filter ini.'}</div> : (<>
        <div className="tblwrap"><table><thead><tr><th>Nomor</th><th>{jenis === 'refund' ? 'Pemohon' : 'Sekolah / penerima'}</th><th>Kompetisi</th><th>Pengaju</th><th style={{ textAlign: 'right' }}>Nominal</th><th>Status</th>{isSuper(me) && <th aria-label="Hapus" />}</tr></thead><tbody>
          {d.item.map((p: Data) => (
            <tr key={p.id} className="fins-klik" onClick={() => buka(p.id)}>
              <td><b>{p.nomor}</b><div className="tiny muted">{tglJam(p.diterima)}</div></td>
              <td style={{ minWidth: 180 }}><b>{jenis === 'refund' ? p.penerima : p.sekolah || p.penerima}</b>{jenis === 'cashback' && <div className="tiny muted">{p.penerima}{p.metode === 'tunai' && ' · tunai'}</div>}</td>
              <td>{p.kompetisi || '—'}</td>
              <td>{p.pengaju}<div className="tiny muted">{p.divisi}</div></td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><b>{rupiah(p.nominal)}</b></td>
              <td><span className={'badge ' + (WARNA_STATUS[p.status] ?? '')}>{p.statusLabel}</span></td>
              {isSuper(me) && <td style={{ width: 1 }}><TombolHapus ikonSaja jenis="klaim" id={p.id} nomor={p.nomor} selesai={muat} /></td>}
            </tr>))}
        </tbody></table></div>
        {d.halamanAkhir > 1 && <div className="fins-halaman">
          <button type="button" className="btn ghost sm auto" disabled={d.halaman <= 1 || memuat} onClick={() => keHalaman(d.halaman - 1)}><Ikon n="chevron-left" />Sebelumnya</button>
          <div className="fins-halaman-no">{daftarHalaman(d.halaman, d.halamanAkhir).map((n, k) => n === '…' ? <span key={'e' + k}>…</span>
            : <button key={n} type="button" className={n === d.halaman ? 'on' : ''} disabled={memuat} onClick={() => keHalaman(n)}>{n}</button>)}</div>
          <button type="button" className="btn ghost sm auto" disabled={d.halaman >= d.halamanAkhir || memuat} onClick={() => keHalaman(d.halaman + 1)}>Berikutnya<Ikon n="chevron-right" /></button>
        </div>}</>)}
    </div>
  </>);
}

function BilahTutup({ judul, kanan }: { judul: string; kanan?: React.ReactNode }) {
  const { tutupSheet } = useAplikasi();
  return <div className="fins-bar"><b>{judul}</b><span className="fins-bar-aksi">{kanan}<button type="button" className="btn ghost sm auto" onClick={tutupSheet} aria-label="Tutup"><Ikon n="x" />Tutup</button></span></div>;
}

function DetailKlaim({ id, segarkan }: { id: number; segarkan: () => void }) {
  const { me, galat, toast, muatInbox, tutupSheet } = useAplikasi();
  const [d, setD] = useState<Data | null>(null), [kategori, setKategori] = useState<Data[]>([]);
  const muat = useCallback(() => api<Data>('kl_detail', { id }, true).then(setD).catch(galat), [id, galat]);
  useEffect(() => { muat(); api<Data[]>('kategori_daftar', {}, true).then(setKategori).catch(() => {}); }, [muat]);
  if (!d) return <><BilahTutup judul="Detail pengajuan" /><div className="skel" style={{ height: 320 }} /></>;
  const jenis = d.jenis as Jenis, selesai = () => { muat(); segarkan(); muatInbox(); };
  const lamp = (j: string) => d.lampiran.filter((x: Data) => x.jenis === j);
  const salin = (t: string) => navigator.clipboard.writeText(t).then(() => toast('Disalin: ' + t));
  const kv = (k: string, v: unknown) => (v || v === 0 ? <div className="kv"><span>{k}</span><b style={{ textAlign: 'right' }}>{String(v)}</b></div> : null);
  const Galeri = ({ l }: { l: Data[] }) => <div className="fins-lamp">{l.map((x) => <a key={x.id} href={x.url} target="_blank" rel="noreferrer">
    {x.mime.startsWith('image/') ? <img src={x.url} alt={x.nama} /> : <span className="ik-berkas"><Ikon n="file-text" /></span>}<span>{x.nama}<small>{ukuranBerkas(x.ukuran)}</small></span></a>)}</div>;
  return (<div className="fins-det">
    <BilahTutup judul={`${NAMA[jenis]} ${d.nomor}`} kanan={<TombolHapus jenis="klaim" id={d.id} nomor={d.nomor} selesai={() => { segarkan(); tutupSheet(); }} />} />
    <div className="fins-det-kepala">
      <div style={{ minWidth: 0 }}><div className="tiny muted">{d.nomor} · masuk {tglJam(d.diterima)}</div>
        <h3 style={{ margin: '2px 0' }}>{jenis === 'refund' ? d.penerima : d.sekolah || d.penerima}</h3>
        <div className="tiny">diajukan {d.pengaju}{d.pengajuJabatan && ` · ${d.pengajuJabatan}`}{d.divisi && ` · ${d.divisi}`}</div></div>
      <div style={{ textAlign: 'right' }}><div className="fins-total">{rupiah(d.nominal)}</div><span className={'badge ' + (WARNA_STATUS[d.status] ?? '')}>{d.statusLabel}</span></div>
    </div>
    {d.catatan && ['revisi', 'ditolak'].includes(d.status) && <div className="warn" style={{ marginTop: 10 }}><b>Catatan:</b> {d.catatan}</div>}
    <div className="grid-2" style={{ marginTop: 12 }}>
      <div>
        <div className="card"><h3><Ikon n="file-text" />Rincian</h3>
          {kv('Kompetisi', d.kompetisi)}
          {jenis === 'refund' ? <>{kv('Pemohon refund', d.penerima)}{kv('No. WA pemohon', d.penerimaHp)}</>
            : <>{kv('Sekolah', d.sekolah)}{kv('Wilayah', [d.kota, d.provinsi].filter(Boolean).join(', '))}{kv('Penerima', d.penerima)}{kv('No. HP', d.penerimaHp)}
              {d.jumlahPeserta ? kv('Peserta × potongan', `${d.jumlahPeserta} × ${rupiah(d.potongan ?? 0)}`) : null}{kv('Diberikan melalui', d.metode === 'tunai' ? 'Tunai di lokasi' : 'Transfer')}</>}
          <div className="kv"><b>{jenis === 'refund' ? 'Nominal refund' : 'Total cashback'}</b><b>{rupiah(d.nominal)}</b></div>
          {d.alasan && <p style={{ whiteSpace: 'pre-line', marginBottom: 0 }}><span className="tiny muted">{jenis === 'refund' ? 'Alasan refund' : 'Keterangan'}:</span><br />{d.alasan}</p>}
          {d.boleh.kategori ? <><label>Kategori biaya</label>
            <select value={d.kategoriId ?? 0} onChange={(e) => api<{ pesan: string }>('kl_kategori', { id, kategoriId: +e.target.value }).then(() => { toast('Kategori disimpan'); selesai(); }).catch(galat)}>
              <option value={0}>— pilih kategori —</option>{kategori.filter((k) => k.aktif && k.arah !== 'masuk').map((k) => <option key={k.id} value={k.id}>{k.nama}</option>)}</select></>
            : d.kategori && kv('Kategori', d.kategori)}
        </div>
        {d.metode !== 'tunai' && <div className="card"><h3><Ikon n="landmark" />Rekening tujuan</h3>
          {kv('Bank', d.bank.nama || '—')}
          <div className="kv"><span>Nomor rekening</span><span><b>{d.bank.rekening || '—'}</b>{d.bank.rekening && <button className="btn ghost sm auto" style={{ marginLeft: 6 }} onClick={() => salin(d.bank.rekening)} aria-label="Salin nomor rekening"><Ikon n="copy" /></button>}</span></div>
          {kv('Atas nama', d.bank.atasNama || '—')}</div>}
        <div className="card"><h3><Ikon n="image" />Lampiran</h3>
          {lamp('acc').length > 0 && <><div className="tiny muted" style={{ margin: '6px 0 4px' }}>Surat ACC SPV / Manager</div><Galeri l={lamp('acc')} /></>}
          {lamp('bukti').length > 0 && <><div className="tiny muted" style={{ margin: '6px 0 4px' }}>{jenis === 'refund' ? 'Bukti pengajuan (chat WA)' : 'Bukti pendukung'}</div><Galeri l={lamp('bukti')} /></>}
          {lamp('transfer').length > 0 && <><div className="tiny muted" style={{ margin: '6px 0 4px' }}>{d.metode === 'tunai' ? 'Bukti penyerahan tunai' : 'Bukti transfer'}</div><Galeri l={lamp('transfer')} /></>}
          {!d.lampiran.length && <div className="tiny muted">Tidak ada lampiran.</div>}</div>
      </div>
      <div>
        {d.boleh.verifikasi && <Putusan judul="Verifikasi Finance" aksi="kl_verifikasi" id={id} selesai={selesai}
          ket={d.batasDirektur > 0 && d.nominal > d.batasDirektur ? `Nominal di atas ${rupiah(d.batasDirektur)}: setelah diverifikasi menunggu persetujuan Direktur.` : 'Setelah diverifikasi, pengajuan siap ditransfer.'} />}
        {d.boleh.direktur && <Putusan judul="Persetujuan Direktur" aksi="kl_direktur" id={id} selesai={selesai} ket={`Nominal ${rupiah(d.nominal)} melebihi batas ${rupiah(d.batasDirektur)}.`} />}
        {d.boleh.selesaikan && <Selesaikan d={d} selesai={selesai} />}
        <div className="card"><h3><Ikon n="badge-check" />Proses</h3>
          {kv('Verifikasi Finance', d.verifikasi.nama ? `${d.verifikasi.nama} · ${tglJam(d.verifikasi.waktu)}` : '—')}
          {(d.perluDirektur || d.direktur.nama) && kv('Direktur', d.direktur.nama ? `${d.direktur.nama} · ${tglJam(d.direktur.waktu)}` : 'menunggu')}
          {d.cairNominal != null && kv(d.metode === 'tunai' ? 'Diserahkan' : 'Ditransfer', `${rupiah(d.cairNominal)} · ${tglPendek(d.cairTanggal)} · ${d.rekening ?? ''} · ${d.cairNama}`)}</div>
        {d.transaksi.length > 0 && <div className="card"><h3><Ikon n="wallet" />Transaksi kas</h3>
          {d.transaksi.map((t: Data) => <div key={t.id} className="kv"><span>Keluar · {t.rekening}<div className="tiny muted">{tglPendek(t.tanggal)} · {t.mutasiId ? '✓ cocok dengan mutasi bank' : 'belum cocok dengan mutasi bank'}</div></span><b>{rupiah(t.nominal)}</b></div>)}</div>}
        <div className="card"><h3><Ikon n="history" />Riwayat</h3>
          <ul className="fins-riwayat">{d.riwayat.map((r: Data) => <li key={r.id}><b>{labelAksi(r.aksi)}</b>{r.catatan && <span>{r.catatan}</span>}<small>{r.oleh} · {tglJam(r.waktu)}</small></li>)}</ul></div>
      </div>
    </div>
    {me?.peran === 'viewer' && <div className="tiny muted" style={{ marginTop: 8 }}>Anda masuk sebagai Viewer (hanya melihat).</div>}
    <button type="button" className="btn ghost" style={{ marginTop: 8 }} onClick={tutupSheet}>Tutup</button>
  </div>);
}

function Putusan({ judul, aksi, id, ket, selesai }: { judul: string; aksi: string; id: number; ket: string; selesai: () => void }) {
  const { toast, galat, yakin } = useAplikasi();
  const [catatan, setCatatan] = useState(''), [kirim, setKirim] = useState(false);
  const putus = async (keputusan: 'setuju' | 'revisi' | 'tolak') => {
    if (keputusan !== 'setuju' && !catatan.trim()) { toast('Tulis catatan / alasan untuk pengaju', true); return; }
    if (keputusan === 'tolak' && !(await yakin('Tolak pengajuan ini?', 'Pengaju akan diberi tahu lewat HRIS.', { ya: 'Tolak' }))) return;
    setKirim(true);
    api<{ pesan: string }>(aksi, { id, keputusan, catatan }).then((r) => { toast(r.pesan); selesai(); }).catch(galat).finally(() => setKirim(false));
  };
  return (<div className="card fins-aksi"><h3><Ikon n="badge-check" />{judul}</h3>
    <div className="tiny muted">{ket}</div>
    <label>Catatan <span className="tiny muted">(wajib bila revisi / tolak)</span></label>
    <textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="mis. lampirkan bukti chat yang jelas / nominal tidak sesuai" />
    <div className="row" style={{ marginTop: 10 }}>
      <button className="btn green" disabled={kirim} onClick={() => putus('setuju')}><Ikon n="check" />Setujui</button>
      <button className="btn ghost" disabled={kirim} onClick={() => putus('revisi')}><Ikon n="undo-2" />Minta revisi</button>
      <button className="btn ghost red-teks" disabled={kirim} onClick={() => putus('tolak')}><Ikon n="x" />Tolak</button>
    </div></div>);
}

function Selesaikan({ d, selesai }: { d: Data; selesai: () => void }) {
  const { toast, galat } = useAplikasi();
  const tunai = d.metode === 'tunai';
  const [rek, setRek] = useState<Data[]>([]);
  const [v, setV] = useState({ rekeningId: 0, tanggal: todayStr(), nominal: String(d.nominal), catatan: '' });
  const [bukti, setBukti] = useState<File[]>([]), [kirim, setKirim] = useState(false);
  useEffect(() => { api<Data[]>('rek_daftar', {}, true).then((r) => { const a = r.filter((x) => x.aktif); setRek(a); if (a.length === 1) setV((x) => ({ ...x, rekeningId: a[0].id })); }).catch(galat); }, [galat]);
  const simpan = async () => {
    if (!v.rekeningId) { toast(tunai ? 'Pilih kas / rekening sumber' : 'Pilih rekening sumber dana', true); return; }
    if (!bukti.length) { toast(tunai ? 'Unggah foto bukti penyerahan tunai' : 'Unggah gambar bukti transfer', true); return; }
    setKirim(true);
    try {
      const b = await Promise.all(bukti.map((f) => siapkanLampiran(f)));
      const r = await api<{ pesan: string }>('kl_selesaikan', { id: d.id, ...v, nominal: angkaDariTeks(v.nominal), bukti: b });
      toast(r.pesan); selesai();
    } catch (e) { galat(e); } finally { setKirim(false); }
  };
  return (<div className="card fins-aksi"><h3><Ikon n="hand-coins" />{tunai ? 'Serahkan tunai' : 'Transfer'}</h3>
    <div className="tiny muted">{tunai ? <>Diberikan <b>tunai di lokasi</b> kepada <b>{d.penerima}</b>. Unggah foto serah terima / kuitansi.</>
      : <>Transfer ke <b>{d.bank.nama} {d.bank.rekening}</b> a.n. <b>{d.bank.atasNama}</b>, lalu unggah bukti transfernya.</>}
      {' '}Setelah disimpan status menjadi <b>Selesai</b> dan bukti tampil di HRIS pengaju.</div>
    <label>{tunai ? 'Sumber (kas / rekening)' : 'Rekening sumber'}</label>
    <select value={v.rekeningId} onChange={(e) => setV({ ...v, rekeningId: +e.target.value })}><option value={0}>— pilih —</option>
      {rek.map((r) => <option key={r.id} value={r.id}>{r.nama} · saldo {rupiah(r.saldo)}</option>)}</select>
    {!rek.length && <div className="tiny muted">Belum ada rekening. Tambahkan di menu Kas & Bank.</div>}
    <div className="row"><div><label>Tanggal</label><input type="date" value={v.tanggal} max={todayStr()} onChange={(e) => setV({ ...v, tanggal: e.target.value })} /></div>
      <div><label>Nominal</label><input inputMode="numeric" value={Number(angkaDariTeks(v.nominal)).toLocaleString('id-ID')} onChange={(e) => setV({ ...v, nominal: e.target.value })} /></div></div>
    <label>{tunai ? 'Foto bukti penyerahan *' : 'Bukti transfer *'} <span className="tiny muted">(gambar / PDF, maks. 5 berkas; foto dikecilkan otomatis)</span></label>
    <label className="fins-unggah"><Ikon n="upload" /><span>{bukti.length ? `${bukti.length} berkas dipilih — ganti` : 'Pilih gambar bukti'}</span>
      <input type="file" multiple hidden accept="image/*,application/pdf" onChange={(e) => { setBukti([...(e.target.files ?? [])].filter((f) => { const g = cekLampiran(f); if (g) { toast(g, true); return false; } return true; }).slice(0, 5)); e.target.value = ''; }} /></label>
    {bukti.length > 0 && <div className="fins-pratinjau">{bukti.map((f, n) => <Pratinjau key={n} f={f} />)}</div>}
    <label>Catatan <span className="tiny muted">(opsional)</span></label><input value={v.catatan} onChange={(e) => setV({ ...v, catatan: e.target.value })} />
    <button className="btn" style={{ marginTop: 12 }} disabled={kirim || !bukti.length} onClick={simpan}>{kirim ? <><span className="spin" /> Menyimpan…</> : <><Ikon n="check" />Simpan bukti · Selesai</>}</button>
  </div>);
}
function Pratinjau({ f }: { f: File }) {
  const [url, setUrl] = useState('');
  useEffect(() => { if (!f.type.startsWith('image/')) return; const u = URL.createObjectURL(f); setUrl(u); return () => URL.revokeObjectURL(u); }, [f]);
  return <div className="fins-pratinjau-isi">{url ? <img src={url} alt={f.name} /> : <span><Ikon n="file-text" /></span>}<small>{f.name}</small></div>;
}
