'use client';
/* Pengajuan Dana: daftar per status + detail (verifikasi, persetujuan Direktur, pencairan, tinjau LPJ) */
import { useCallback, useEffect, useRef, useState } from 'react';
import { bisaKelola, useAplikasi } from '@/components/Aplikasi';
import { Ikon } from '@/components/Ikon';
import { AnalisisPengajuan } from '@/components/Analisis';
import { TombolHapus, TombolZip } from '@/components/AksiPengajuan';
import { isSuper } from '@/components/Aplikasi';
import { api } from '@/lib/klien/api';
import { rupiah, tglPendek, todayStr } from '@/lib/klien/format';
import { angkaDariTeks, cekLampiran, siapkanLampiran, tglJam, ukuranBerkas, WARNA_STATUS } from '@/lib/klien/fins';

type Ringkas = { id: number; nomor: string; pengaju: string; nik: string; divisi: string; kebutuhan: string; total: number; status: string; statusLabel: string; kategori: string;
  perluDirektur: boolean; cairNominal: number | null; cairTanggal: string | null; lpjTotal: number | null; diterima: string };
type Data = { item: Ringkas[]; jumlah: number; totalNominal: number; halaman: number; halamanAkhir: number; perHalaman: number;
  hitung: Record<string, { n: number; total: number }>; divisi: string[]; label: Record<string, string> };
const TAB: [string, string, string][] = [['aktif', 'Menunggu', 'clock'], ['pencairan', 'Siap transfer', 'send'], ['revisi', 'Revisi', 'pencil'],
  ['ditolak', 'Ditolak', 'circle-x'], ['selesai', 'Selesai', 'circle-check'], ['', 'Semua', 'layers']];
const MENUNGGU = ['verifikasi', 'direktur', 'pencairan', 'lpj_review', 'revisi', 'lpj'];
type Filter = { status: string; cari: string; divisi: string; mode: '' | 'hari' | 'bulan'; tanggal: string; bulan: string; halaman: number };
const AWAL: Filter = { status: 'aktif', cari: '', divisi: '', mode: '', tanggal: '', bulan: '', halaman: 1 };
/* nomor halaman ringkas: 1 … 4 5 [6] 7 8 … 20 */
const daftarHalaman = (kini: number, akhir: number): (number | '…')[] => {
  const s = new Set([1, akhir, kini - 2, kini - 1, kini, kini + 1, kini + 2].filter((n) => n >= 1 && n <= akhir));
  const l = [...s].sort((a, b) => a - b), h: (number | '…')[] = [];
  l.forEach((n, k) => { if (k && n - l[k - 1] > 1) h.push('…'); h.push(n); });
  return h;
};

export default function Pengajuan() {
  const { me, galat, bukaSheet } = useAplikasi();
  const [f, setF] = useState<Filter>(AWAL);
  const [d, setD] = useState<Data | null>(null);
  const [memuat, setMemuat] = useState(false);
  const tunda = useRef<ReturnType<typeof setTimeout>>(undefined);
  // hanya jawaban permintaan terakhir yang dipakai (filter bisa berubah cepat)
  const urut = useRef(0);
  const muat = useCallback(() => {
    const n = ++urut.current; setMemuat(true);
    return api<Data>('pd_daftar', { status: f.status, cari: f.cari.trim(), divisi: f.divisi, tanggal: f.mode === 'hari' ? f.tanggal : '', bulan: f.mode === 'bulan' ? f.bulan : '', halaman: f.halaman }, true)
      .then((x) => { if (n === urut.current) setD(x); }).catch(galat).finally(() => { if (n === urut.current) setMemuat(false); });
  }, [f, galat]);
  // ubah filter apa pun = kembali ke halaman 1
  const ubah = (x: Partial<Filter>) => setF((a) => ({ ...a, ...x, halaman: 1 }));
  const keHalaman = (h: number) => { setF((a) => ({ ...a, halaman: h })); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const adaFilter = !!(f.cari || f.divisi || f.mode);
  useEffect(() => { clearTimeout(tunda.current); tunda.current = setTimeout(muat, f.cari ? 300 : 0); return () => clearTimeout(tunda.current); }, [muat, f.cari]);
  const buka = useCallback((id: number) => bukaSheet(<Detail id={id} segarkan={muat} />, { besar: true, saatTutup: muat }), [bukaSheet, muat]);
  // parameter URL (?status=, ?id=) dibaca sekali saat halaman dibuka
  const sudahUrl = useRef(false);
  useEffect(() => {
    if (sudahUrl.current) return;
    sudahUrl.current = true;
    const u = new URLSearchParams(window.location.search);
    if (u.get('status') !== null) setF((x) => ({ ...x, status: u.get('status') ?? '', halaman: 1 }));
    const id = Number(u.get('id')); if (id) buka(id);
  }, [buka]);
  const jml = (k: string) => (k === 'aktif' ? MENUNGGU.reduce((a, s) => a + (d?.hitung[s]?.n ?? 0), 0) : k ? d?.hitung[k]?.n ?? 0 : 0);
  const dari = d && d.jumlah ? (d.halaman - 1) * d.perHalaman + 1 : 0, sampai = d ? Math.min(d.jumlah, d.halaman * d.perHalaman) : 0;
  return (<>
    <AnalisisPengajuan jenis="dana" />
    <div className="seg fins-tab">{TAB.map(([k, t, ic]) => <button key={k} className={f.status === k ? 'on' : ''} onClick={() => ubah({ status: k })}><Ikon n={ic} />{t}{jml(k) > 0 && <span className="fins-n">{jml(k)}</span>}</button>)}
      {!TAB.some(([k]) => k === f.status) && <button className="on" onClick={() => ubah({ status: 'aktif' })} title="Kembali ke Menunggu"><Ikon n="filter" />{d?.label[f.status] ?? f.status}<Ikon n="x" /></button>}</div>
    <div className="card">
      <div className="fins-filter fins-filter-pd">
        <div className="fins-cari"><Ikon n="search" /><input placeholder="Cari nomor, nama / NIK pengaju, kebutuhan, divisi…" value={f.cari} onChange={(e) => ubah({ cari: e.target.value })} />
          {f.cari && <button type="button" onClick={() => ubah({ cari: '' })} aria-label="Hapus pencarian"><Ikon n="x" /></button>}</div>
        <select value={f.divisi} onChange={(e) => ubah({ divisi: e.target.value })}><option value="">Semua divisi</option>{d?.divisi.map((x) => <option key={x}>{x}</option>)}</select>
        <select value={f.mode} onChange={(e) => { const mode = e.target.value as Filter['mode']; ubah({ mode, tanggal: mode === 'hari' ? f.tanggal || todayStr() : f.tanggal, bulan: mode === 'bulan' ? f.bulan || todayStr().slice(0, 7) : f.bulan }); }} title="Tanggal masuk">
          <option value="">Semua tanggal</option><option value="hari">Per hari</option><option value="bulan">Per bulan</option></select>
        {f.mode === 'hari' && <input type="date" value={f.tanggal} max={todayStr()} onChange={(e) => ubah({ tanggal: e.target.value })} title="Tanggal masuk" />}
        {f.mode === 'bulan' && <input type="month" value={f.bulan} onChange={(e) => ubah({ bulan: e.target.value })} title="Bulan masuk" />}
        {adaFilter && <button type="button" className="btn ghost sm auto" onClick={() => setF({ ...AWAL, status: f.status })}><Ikon n="undo-2" />Reset</button>}
        <TombolZip jenis="dana" adaTanggal={!!f.mode} filter={{ status: f.status, cari: f.cari.trim(), divisi: f.divisi, tanggal: f.mode === 'hari' ? f.tanggal : '', bulan: f.mode === 'bulan' ? f.bulan : '' }} />
      </div>
      {d && <div className="fins-ringkas tiny muted">{d.jumlah ? <>Menampilkan <b>{dari}–{sampai}</b> dari <b>{d.jumlah}</b> pengajuan · total <b>{rupiah(d.totalNominal)}</b></> : null}{memuat && <span className="spin" />}</div>}
      {!d ? <div className="skel" style={{ height: 200, marginTop: 12 }} /> : !d.item.length ? <div className="empty"><Ikon n="hand-coins" />{f.status === 'aktif' && !adaFilter ? 'Tidak ada pengajuan yang menunggu. Semua sudah diproses.' : 'Tidak ada pengajuan pada filter ini.'}</div> : (<>
        <div className="tblwrap"><table><thead><tr><th>Nomor</th><th>Kebutuhan</th><th>Pengaju</th><th style={{ textAlign: 'right' }}>Total</th><th>Status</th>{isSuper(me) && <th aria-label="Hapus" />}</tr></thead><tbody>
          {d.item.map((p) => (
            <tr key={p.id} className="fins-klik" onClick={() => buka(p.id)}>
              <td><b>{p.nomor}</b><div className="tiny muted">{tglJam(p.diterima)}</div></td>
              <td style={{ minWidth: 180 }}><b>{p.kebutuhan}</b>{p.kategori && <div className="tiny muted">{p.kategori}</div>}</td>
              <td>{p.pengaju}<div className="tiny muted">{p.divisi}</div></td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><b>{rupiah(p.total)}</b>{p.cairNominal != null && <div className="tiny muted">cair {rupiah(p.cairNominal)}</div>}</td>
              <td><span className={'badge ' + (WARNA_STATUS[p.status] ?? '')}>{p.statusLabel}</span></td>
              {isSuper(me) && <td style={{ width: 1 }}><TombolHapus ikonSaja jenis="dana" id={p.id} nomor={p.nomor} selesai={muat} /></td>}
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

/* ---------------- detail ---------------- */
type Detail = Ringkas & { jabatan: string; keterangan: string; rincian: { item: string; qty: number; satuan: string; harga: number }[]; linkRincian: string;
  bank: { nama: string; rekening: string; atasNama: string }; atasan: { nama: string; waktu: string | null; catatan: string }; kategoriId: number | null;
  verifikasi: { nama: string; waktu: string | null }; direktur: { nama: string; waktu: string | null }; perluLpj: boolean; rekening: string | null; cairNama: string;
  lpj: { item: { item: string; nominal: number }[]; catatan: string } | null; catatan: string; batasDirektur: number;
  lampiran: { id: number; jenis: string; nama: string; mime: string; ukuran: number; url: string }[];
  riwayat: { id: number; aksi: string; dari: string; ke: string; catatan: string; oleh: string; waktu: string }[];
  transaksi: { id: number; rekening: string; tanggal: string; arah: string; nominal: number; keterangan: string; mutasiId: number | null }[];
  boleh: { verifikasi: boolean; direktur: boolean; cairkan: boolean; lpj: boolean; kategori: boolean } };

function BilahTutup({ judul, kanan }: { judul: string; kanan?: React.ReactNode }) {
  const { tutupSheet } = useAplikasi();
  return <div className="fins-bar"><b>{judul}</b><span className="fins-bar-aksi">{kanan}<button type="button" className="btn ghost sm auto" onClick={tutupSheet} aria-label="Tutup"><Ikon n="x" />Tutup</button></span></div>;
}

function Detail({ id, segarkan }: { id: number; segarkan: () => void }) {
  const { me, galat, toast, muatInbox, tutupSheet } = useAplikasi();
  const [d, setD] = useState<Detail | null>(null);
  const [kategori, setKategori] = useState<{ id: number; nama: string; arah: string; aktif: boolean }[]>([]);
  const muat = useCallback(() => api<Detail>('pd_detail', { id }, true).then(setD).catch(galat), [id, galat]);
  useEffect(() => { muat(); api<typeof kategori>('kategori_daftar', {}, true).then(setKategori).catch(() => {}); }, [muat]);
  if (!d) return <><BilahTutup judul="Detail pengajuan" /><div className="skel" style={{ height: 320 }} /></>;
  const selesai = () => { muat(); segarkan(); muatInbox(); };
  const lamp = (j: string) => d.lampiran.filter((x) => x.jenis === j);
  const salin = (t: string) => navigator.clipboard.writeText(t).then(() => toast('Disalin: ' + t));
  return (<div className="fins-det">
    <BilahTutup judul={d.nomor || 'Detail pengajuan'} kanan={<TombolHapus jenis="dana" id={d.id} nomor={d.nomor} selesai={() => { segarkan(); tutupSheet(); }} />} />
    <div className="fins-det-kepala">
      <div style={{ minWidth: 0 }}><div className="tiny muted">{d.nomor} · masuk {tglJam(d.diterima)}</div>
        <h3 style={{ margin: '2px 0' }}>{d.kebutuhan}</h3>
        <div className="tiny">{d.pengaju}{d.jabatan && ` · ${d.jabatan}`}{d.divisi && ` · ${d.divisi}`}{d.nik && ` · ${d.nik}`}</div></div>
      <div style={{ textAlign: 'right' }}><div className="fins-total">{rupiah(d.total)}</div><span className={'badge ' + (WARNA_STATUS[d.status] ?? '')}>{d.statusLabel}</span></div>
    </div>
    {d.catatan && ['revisi', 'ditolak', 'lpj'].includes(d.status) && <div className="warn" style={{ marginTop: 10 }}><b>Catatan:</b> {d.catatan}</div>}

    <div className="grid-2" style={{ marginTop: 12 }}>
      <div>
        <div className="card"><h3><Ikon n="file-text" />Rincian</h3>
          {d.keterangan && <p style={{ marginTop: 0, whiteSpace: 'pre-line' }}>{d.keterangan}</p>}
          {d.rincian.map((r, n) => <div key={n} className="kv"><span>{r.item}<div className="tiny muted">{r.qty} {r.satuan} × {rupiah(r.harga)}</div></span><b>{rupiah(r.qty * r.harga)}</b></div>)}
          {d.rincian.length > 0 && <div className="kv"><b>Total</b><b>{rupiah(d.total)}</b></div>}
          {d.linkRincian && <div className="tiny" style={{ marginTop: 6 }}><a href={d.linkRincian} target="_blank" rel="noreferrer noopener"><Ikon n="external-link" />Rincian tambahan (tautan)</a></div>}
          {d.boleh.kategori && <><label>Kategori biaya</label>
            <select value={d.kategoriId ?? 0} onChange={(e) => api<{ pesan: string }>('pd_kategori', { id, kategoriId: +e.target.value }).then(() => { toast('Kategori disimpan'); selesai(); }).catch(galat)}>
              <option value={0}>— pilih kategori —</option>{kategori.filter((k) => k.aktif && k.arah !== 'masuk').map((k) => <option key={k.id} value={k.id}>{k.nama}</option>)}</select></>}
          {!d.boleh.kategori && d.kategori && <div className="kv"><span>Kategori</span><b>{d.kategori}</b></div>}
        </div>
        <div className="card"><h3><Ikon n="landmark" />Rekening penerima</h3>
          <div className="kv"><span>Bank</span><b>{d.bank.nama || '—'}</b></div>
          <div className="kv"><span>Nomor rekening</span><span><b>{d.bank.rekening || '—'}</b>{d.bank.rekening && <button className="btn ghost sm auto" style={{ marginLeft: 6 }} onClick={() => salin(d.bank.rekening)} aria-label="Salin nomor rekening"><Ikon n="copy" /></button>}</span></div>
          <div className="kv"><span>Atas nama</span><b>{d.bank.atasNama || '—'}</b></div>
        </div>
        <div className="card"><h3><Ikon n="image" />Lampiran</h3>
          {(['bukti', 'nota', 'transfer'] as const).map((j) => lamp(j).length > 0 && <div key={j}><div className="tiny muted" style={{ margin: '6px 0 4px' }}>{j === 'bukti' ? 'Bukti barang / jasa' : j === 'nota' ? 'Nota LPJ' : 'Bukti transfer'}</div>
            <div className="fins-lamp">{lamp(j).map((l) => <a key={l.id} href={l.url} target="_blank" rel="noreferrer">
              {l.mime.startsWith('image/') ? <img src={l.url} alt={l.nama} /> : <span className="ik-berkas"><Ikon n="file-text" /></span>}<span>{l.nama}<small>{ukuranBerkas(l.ukuran)}</small></span></a>)}</div></div>)}
          {!d.lampiran.length && <div className="tiny muted">Tidak ada lampiran.</div>}
        </div>
      </div>
      <div>
        {d.boleh.verifikasi && <PutusanPanel judul="Verifikasi Finance" aksi="pd_verifikasi" id={id} selesai={selesai}
          ket={d.batasDirektur > 0 && d.total > d.batasDirektur ? `Total di atas ${rupiah(d.batasDirektur)}: setelah diverifikasi akan menunggu persetujuan Direktur.` : 'Setelah diverifikasi, pengajuan siap dicairkan.'} />}
        {d.boleh.direktur && <PutusanPanel judul="Persetujuan Direktur" aksi="pd_direktur" id={id} selesai={selesai} ket={`Total ${rupiah(d.total)} melebihi batas ${rupiah(d.batasDirektur)}.`} />}
        {d.boleh.cairkan && <Pencairan d={d} selesai={selesai} />}
        {d.boleh.lpj && <TinjauLpj d={d} selesai={selesai} />}
        {d.lpj && !d.boleh.lpj && <div className="card"><h3><Ikon n="file-text" />LPJ</h3>
          {d.lpj.item.map((x, n) => <div key={n} className="kv"><span>{x.item}</span><span>{rupiah(x.nominal)}</span></div>)}
          <div className="kv"><b>Total realisasi</b><b>{rupiah(d.lpjTotal ?? 0)}</b></div>{d.lpj.catatan && <p className="tiny">{d.lpj.catatan}</p>}</div>}
        <div className="card"><h3><Ikon n="badge-check" />Persetujuan</h3>
          {d.atasan.nama && <><div className="kv"><span>Atasan (HRIS)</span><span style={{ textAlign: 'right' }}>{d.atasan.nama}<div className="tiny muted">{tglJam(d.atasan.waktu)}</div></span></div>
            {d.atasan.catatan && <div className="tiny muted">“{d.atasan.catatan}”</div>}</>}
          <div className="kv"><span>Verifikasi Finance</span><span style={{ textAlign: 'right' }}>{d.verifikasi.nama || '—'}<div className="tiny muted">{d.verifikasi.waktu ? tglJam(d.verifikasi.waktu) : ''}</div></span></div>
          {(d.perluDirektur || d.direktur.nama) && <div className="kv"><span>Direktur</span><span style={{ textAlign: 'right' }}>{d.direktur.nama || 'menunggu'}<div className="tiny muted">{d.direktur.waktu ? tglJam(d.direktur.waktu) : ''}</div></span></div>}
          {d.cairNominal != null && <div className="kv"><span>Pencairan</span><span style={{ textAlign: 'right' }}><b>{rupiah(d.cairNominal)}</b><div className="tiny muted">{tglPendek(d.cairTanggal)} · {d.rekening} · {d.cairNama}</div></span></div>}
        </div>
        {d.transaksi.length > 0 && <div className="card"><h3><Ikon n="wallet" />Transaksi kas</h3>
          {d.transaksi.map((t) => <div key={t.id} className="kv"><span>{t.arah === 'keluar' ? 'Keluar' : 'Masuk'} · {t.rekening}<div className="tiny muted">{tglPendek(t.tanggal)} · {t.mutasiId ? '✓ cocok dengan mutasi bank' : 'belum cocok dengan mutasi bank'}</div></span><b>{rupiah(t.nominal)}</b></div>)}</div>}
        <div className="card"><h3><Ikon n="history" />Riwayat</h3>
          <ul className="fins-riwayat">{d.riwayat.map((r) => <li key={r.id}><b>{labelAksi(r.aksi)}</b>{r.catatan && <span>{r.catatan}</span>}<small>{r.oleh} · {tglJam(r.waktu)}</small></li>)}</ul></div>
      </div>
    </div>
    {me?.peran === 'viewer' && <div className="tiny muted" style={{ marginTop: 8 }}>Anda masuk sebagai Viewer (hanya melihat).</div>}
    <button type="button" className="btn ghost" style={{ marginTop: 8 }} onClick={tutupSheet}>Tutup</button>
  </div>);
}
const labelAksi = (a: string) => ({ masuk: 'Pengajuan masuk', kirim_ulang: 'Dikirim ulang setelah revisi', verifikasi_setuju: 'Diverifikasi Finance', verifikasi_revisi: 'Dikembalikan untuk revisi',
  verifikasi_tolak: 'Ditolak Finance', direktur_setuju: 'Disetujui Direktur', direktur_revisi: 'Dikembalikan Direktur', direktur_tolak: 'Ditolak Direktur', cair: 'Dana ditransfer',
  lpj_masuk: 'LPJ dikirim pengaju', lpj_revisi: 'LPJ dikembalikan', lpj_terima: 'LPJ diterima · selesai', batal: 'Dibatalkan pengaju' } as Record<string, string>)[a] ?? a;

/* panel keputusan: setuju / minta revisi / tolak */
function PutusanPanel({ judul, aksi, id, ket, selesai }: { judul: string; aksi: string; id: number; ket: string; selesai: () => void }) {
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
    <textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="mis. lampirkan invoice resmi / nominal tidak sesuai" />
    <div className="row" style={{ marginTop: 10 }}>
      <button className="btn green" disabled={kirim} onClick={() => putus('setuju')}><Ikon n="check" />Setujui</button>
      <button className="btn ghost" disabled={kirim} onClick={() => putus('revisi')}><Ikon n="undo-2" />Minta revisi</button>
      <button className="btn ghost red-teks" disabled={kirim} onClick={() => putus('tolak')}><Ikon n="x" />Tolak</button>
    </div></div>);
}

function Pencairan({ d, selesai }: { d: Detail; selesai: () => void }) {
  const { toast, galat } = useAplikasi();
  const [rek, setRek] = useState<{ id: number; nama: string; jenis: string; saldo: number; aktif: boolean }[]>([]);
  const [v, setV] = useState({ rekeningId: 0, tanggal: todayStr(), nominal: String(d.total), catatan: '', perluLpj: false });
  const [bukti, setBukti] = useState<File[]>([]), [kirim, setKirim] = useState(false);
  useEffect(() => { api<typeof rek>('rek_daftar', {}, true).then((r) => { const a = r.filter((x) => x.aktif); setRek(a); if (a.length === 1) setV((x) => ({ ...x, rekeningId: a[0].id })); }).catch(galat); }, [galat]);
  const cairkan = async () => {
    if (!v.rekeningId) { toast('Pilih rekening sumber dana', true); return; }
    if (!bukti.length) { toast('Unggah gambar bukti transfer terlebih dahulu', true); return; }
    setKirim(true);
    try {
      const b = await Promise.all(bukti.map((f) => siapkanLampiran(f)));
      const r = await api<{ pesan: string }>('pd_cairkan', { id: d.id, ...v, nominal: angkaDariTeks(v.nominal), bukti: b });
      toast(r.pesan); selesai();
    } catch (e) { galat(e); } finally { setKirim(false); }
  };
  return (<div className="card fins-aksi"><h3><Ikon n="hand-coins" />Transfer dana</h3>
    <div className="tiny muted">Transfer ke <b>{d.bank.nama} {d.bank.rekening}</b> a.n. <b>{d.bank.atasNama}</b>, lalu unggah bukti transfernya di sini.
      Setelah disimpan, status menjadi <b>Selesai</b> dan bukti transfer tampil di HRIS pengaju.</div>
    <label>Rekening sumber</label>
    <select value={v.rekeningId} onChange={(e) => setV({ ...v, rekeningId: +e.target.value })}><option value={0}>— pilih rekening —</option>
      {rek.map((r) => <option key={r.id} value={r.id}>{r.nama} · saldo {rupiah(r.saldo)}</option>)}</select>
    {!rek.length && <div className="tiny muted">Belum ada rekening. Tambahkan di menu Kas & Bank.</div>}
    <div className="row"><div><label>Tanggal transfer</label><input type="date" value={v.tanggal} max={todayStr()} onChange={(e) => setV({ ...v, tanggal: e.target.value })} /></div>
      <div><label>Nominal dicairkan</label><input inputMode="numeric" value={Number(angkaDariTeks(v.nominal)).toLocaleString('id-ID')} onChange={(e) => setV({ ...v, nominal: e.target.value })} /></div></div>
    <label>Bukti transfer * <span className="tiny muted">(gambar / PDF, maks. 5 berkas; foto dikecilkan otomatis)</span></label>
    <label className="fins-unggah"><Ikon n="upload" /><span>{bukti.length ? `${bukti.length} berkas dipilih — ganti` : 'Pilih gambar bukti transfer'}</span>
      <input type="file" multiple hidden accept="image/*,application/pdf" onChange={(e) => { setBukti([...(e.target.files ?? [])].filter((f) => { const g = cekLampiran(f); if (g) { toast(g, true); return false; } return true; }).slice(0, 5)); e.target.value = ''; }} /></label>
    {bukti.length > 0 && <div className="fins-pratinjau">{bukti.map((f, n) => <Pratinjau key={n} f={f} />)}</div>}
    <label className="fins-cek"><input type="checkbox" checked={v.perluLpj} onChange={(e) => setV({ ...v, perluLpj: e.target.checked })} />Minta LPJ (nota realisasi) dari pengaju sebelum selesai</label>
    <label>Catatan <span className="tiny muted">(opsional)</span></label><input value={v.catatan} onChange={(e) => setV({ ...v, catatan: e.target.value })} />
    <button className="btn" style={{ marginTop: 12 }} disabled={kirim || !bukti.length} onClick={cairkan}>{kirim ? <><span className="spin" /> Menyimpan…</> : <><Ikon n="check" />{v.perluLpj ? 'Simpan bukti transfer · tunggu LPJ' : 'Simpan bukti transfer · Selesai'}</>}</button>
  </div>);
}

/* pratinjau gambar yang dipilih sebelum diunggah */
function Pratinjau({ f }: { f: File }) {
  const [url, setUrl] = useState('');
  useEffect(() => { if (!f.type.startsWith('image/')) return; const u = URL.createObjectURL(f); setUrl(u); return () => URL.revokeObjectURL(u); }, [f]);
  return <div className="fins-pratinjau-isi">{url ? <img src={url} alt={f.name} /> : <span><Ikon n="file-text" /></span>}<small>{f.name}</small></div>;
}

function TinjauLpj({ d, selesai }: { d: Detail; selesai: () => void }) {
  const { toast, galat } = useAplikasi();
  const sisa = Math.max(0, (d.cairNominal ?? 0) - (d.lpjTotal ?? 0));
  const [catatan, setCatatan] = useState(''), [kembali, setKembali] = useState(sisa > 0), [nom, setNom] = useState(String(sisa)), [kirim, setKirim] = useState(false);
  const [rek, setRek] = useState<{ id: number; nama: string; aktif: boolean }[]>([]), [rekId, setRekId] = useState(0), [tgl, setTgl] = useState(todayStr());
  useEffect(() => { api<typeof rek>('rek_daftar', {}, true).then((r) => setRek(r.filter((x) => x.aktif))).catch(() => {}); }, []);
  const putus = (keputusan: 'terima' | 'revisi') => {
    if (keputusan === 'revisi' && !catatan.trim()) { toast('Tulis apa yang perlu diperbaiki', true); return; }
    setKirim(true);
    api<{ pesan: string }>('pd_lpj_putus', { id: d.id, keputusan, catatan, pengembalian: keputusan === 'terima' && kembali ? angkaDariTeks(nom) : 0, rekeningId: rekId, tanggal: tgl })
      .then((r) => { toast(r.pesan); selesai(); }).catch(galat).finally(() => setKirim(false));
  };
  const selisih = (d.cairNominal ?? 0) - (d.lpjTotal ?? 0);
  return (<div className="card fins-aksi"><h3><Ikon n="file-text" />Tinjau LPJ</h3>
    {d.lpj?.item.map((x, n) => <div key={n} className="kv"><span>{x.item}</span><span>{rupiah(x.nominal)}</span></div>)}
    <div className="kv"><span>Dicairkan</span><b>{rupiah(d.cairNominal ?? 0)}</b></div>
    <div className="kv"><span>Total realisasi</span><b>{rupiah(d.lpjTotal ?? 0)}</b></div>
    <div className="kv"><span>{selisih >= 0 ? 'Sisa dana' : 'Kekurangan'}</span><b className={selisih < 0 ? 'red-teks' : ''}>{rupiah(Math.abs(selisih))}</b></div>
    {d.lpj?.catatan && <p className="tiny">“{d.lpj.catatan}”</p>}
    {selisih > 0 && <><label className="fins-cek"><input type="checkbox" checked={kembali} onChange={(e) => setKembali(e.target.checked)} />Catat pengembalian sisa dana (uang masuk)</label>
      {kembali && <div className="row"><div><label>Nominal</label><input inputMode="numeric" value={Number(angkaDariTeks(nom)).toLocaleString('id-ID')} onChange={(e) => setNom(e.target.value)} /></div>
        <div><label>Ke rekening</label><select value={rekId} onChange={(e) => setRekId(+e.target.value)}><option value={0}>Rekening pencairan</option>{rek.map((r) => <option key={r.id} value={r.id}>{r.nama}</option>)}</select></div>
        <div><label>Tanggal</label><input type="date" value={tgl} max={todayStr()} onChange={(e) => setTgl(e.target.value)} /></div></div>}</>}
    <label>Catatan</label><textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} />
    <div className="row" style={{ marginTop: 10 }}>
      <button className="btn green" disabled={kirim} onClick={() => putus('terima')}><Ikon n="check" />Terima LPJ & selesai</button>
      <button className="btn ghost" disabled={kirim} onClick={() => putus('revisi')}><Ikon n="undo-2" />Minta perbaikan</button>
    </div></div>);
}
