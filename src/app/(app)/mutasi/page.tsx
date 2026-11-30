'use client';
/* Mutasi Bank: upload CSV/Excel Mandiri, cocokkan otomatis/manual, catat sebagai transaksi, abaikan */
import { useCallback, useEffect, useRef, useState } from 'react';
import { bisaKelola, useAplikasi } from '@/components/Aplikasi';
import { Ikon } from '@/components/Ikon';
import { api } from '@/lib/klien/api';
import { rupiah, tglPendek } from '@/lib/klien/format';
import { bacaBerkas, tglJam } from '@/lib/klien/fins';

type Mut = { id: number; rekening: string; waktu: string; tanggal: string; keterangan: string; referensi: string; debit: number; kredit: number; saldo: number | null;
  status: 'baru' | 'cocok' | 'diabaikan'; cocokJenis: string | null; cocokSkor: number | null; cocokOleh: string; cocokLabel: string; catatan: string };
type Data = { item: Mut[]; ringkas: { baru: number; cocok: number; diabaikan: number }; batch: { id: number; rekening: string; nama: string; jumlah: number; baru: number; ganda: number; dari: string; sampai: string; oleh: string; waktu: string }[] };
type Kat = { id: number; nama: string; arah: string; aktif: boolean };

export default function Mutasi() {
  const { me, galat, toast, bukaSheet, tanya, muatInbox } = useAplikasi();
  const [rek, setRek] = useState<{ id: number; nama: string; jenis: string; aktif: boolean }[]>([]), [kat, setKat] = useState<Kat[]>([]);
  const [f, setF] = useState({ rekeningId: 0, status: 'baru', arah: '', cari: '', dari: '', sampai: '' });
  const [d, setD] = useState<Data | null>(null), [pilih, setPilih] = useState<Set<number>>(new Set()), [unggah, setUnggah] = useState(false);
  const berkas = useRef<HTMLInputElement>(null), tunda = useRef<ReturnType<typeof setTimeout>>(undefined);
  // hanya jawaban permintaan terakhir yang dipakai (filter bisa berubah cepat)
  const urut = useRef(0);
  const muat = useCallback(() => { const n = ++urut.current; return api<Data>('mut_daftar', f, true).then((x) => { if (n === urut.current) { setD(x); setPilih(new Set()); } }).catch(galat); }, [f, galat]);
  useEffect(() => { clearTimeout(tunda.current); tunda.current = setTimeout(muat, f.cari ? 300 : 0); return () => clearTimeout(tunda.current); }, [muat, f.cari]);
  useEffect(() => {
    api<typeof rek>('rek_daftar', {}, true).then((r) => setRek(r.filter((x) => x.jenis === 'bank' && x.aktif))).catch(() => {});
    api<Kat[]>('kategori_daftar', {}, true).then(setKat).catch(() => {});
    const st = new URLSearchParams(window.location.search).get('status'); if (st !== null) setF((x) => ({ ...x, status: st }));
  }, []);
  const kelola = bisaKelola(me), segar = () => { muat(); muatInbox(); };
  const upload = async (file: File) => {
    const rid = f.rekeningId || (rek.length === 1 ? rek[0].id : 0);
    if (!rid) { toast('Pilih dulu rekening bank tujuan mutasi (filter Rekening)', true); return; }
    setUnggah(true);
    try { const r = await api<{ pesan: string }>('mut_upload', { rekeningId: rid, berkas: await bacaBerkas(file), namaFile: file.name }); toast(r.pesan); segar(); }
    catch (e) { galat(e); } finally { setUnggah(false); if (berkas.current) berkas.current.value = ''; }
  };
  const catatBanyak = () => bukaSheet(<FormCatat ids={[...pilih]} kat={kat} masuk={!!d?.item.find((x) => pilih.has(x.id) && x.kredit > 0)} selesai={segar} />);
  const abaikan = async (ids: number[]) => {
    const a = await tanya('Alasan diabaikan (opsional)', '', { judul: `Abaikan ${ids.length} mutasi` });
    if (a === null) return;
    api<{ pesan: string }>('mut_abaikan', { ids, alasan: a }).then((r) => { toast(r.pesan); segar(); }).catch(galat);
  };
  const lepas = (m: Mut) => api<{ pesan: string }>('mut_lepas', { id: m.id }).then((r) => { toast(r.pesan); segar(); }).catch(galat);
  const otomatis = () => api<{ pesan: string }>('mut_otomatis', {}).then((r) => { toast(r.pesan); segar(); }).catch(galat);
  const baru = d?.item.filter((x) => x.status === 'baru') ?? [];
  return (<>
    <div className="card fins-kepala"><div><h3 style={{ margin: 0 }}><Ikon n="landmark" />Mutasi rekening bank</h3>
      <div className="tiny muted">Upload export <b>CSV / Excel</b> dari internet banking Mandiri. Mutasi yang sama tidak masuk dua kali. Pencairan dana & tagihan yang nominal dan tanggalnya cocok langsung dicocokkan otomatis.</div></div>
      {kelola && <div className="row" style={{ flex: '0 0 auto' }}>
        <button className="btn ghost sm auto" onClick={otomatis}><Ikon n="sparkles" />Cocokkan otomatis</button>
        <label className={'btn sm auto' + (unggah ? ' disabled' : '')} style={{ margin: 0 }}>{unggah ? <><span className="spin" /> Memproses…</> : <><Ikon n="upload" />Upload mutasi</>}
          <input ref={berkas} type="file" hidden accept=".csv,.xls,.xlsx,text/csv" disabled={unggah} onChange={(e) => { const x = e.target.files?.[0]; if (x) void upload(x); }} /></label></div>}
    </div>
    {d && d.batch.length > 0 && <details className="card fins-batch"><summary><Ikon n="history" />Riwayat upload ({d.batch.length})</summary>
      {d.batch.map((b) => <div key={b.id} className="kv"><span>{b.nama || 'mutasi'} · {b.rekening}<div className="tiny muted">{tglPendek(b.dari)} – {tglPendek(b.sampai)} · {b.oleh} · {tglJam(b.waktu)}</div></span>
        <span className="tiny">{b.baru} baru · {b.ganda} sudah ada</span></div>)}</details>}
    <div className="seg fins-tab">{([['baru', 'Belum dicocokkan'], ['cocok', 'Sudah cocok'], ['diabaikan', 'Diabaikan'], ['', 'Semua']] as const).map(([k, t]) =>
      <button key={k} className={f.status === k ? 'on' : ''} onClick={() => setF({ ...f, status: k })}>{t}{k && d?.ringkas[k] ? <span className="fins-n">{d.ringkas[k]}</span> : null}</button>)}</div>
    <div className="card">
      <div className="fins-filter">
        <input placeholder="Cari keterangan, referensi, atau nominal…" value={f.cari} onChange={(e) => setF({ ...f, cari: e.target.value })} />
        <select value={f.rekeningId} onChange={(e) => setF({ ...f, rekeningId: +e.target.value })}><option value={0}>Semua rekening</option>{rek.map((r) => <option key={r.id} value={r.id}>{r.nama}</option>)}</select>
        <select value={f.arah} onChange={(e) => setF({ ...f, arah: e.target.value })}><option value="">Masuk & keluar</option><option value="masuk">Uang masuk</option><option value="keluar">Uang keluar</option></select>
        <input type="date" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} title="Dari tanggal" />
        <input type="date" value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} title="Sampai tanggal" />
      </div>
      {kelola && pilih.size > 0 && <div className="note fins-aksi-pilih"><b>{pilih.size}</b> dipilih
        <button className="btn sm auto" onClick={catatBanyak}><Ikon n="check" />Catat sebagai transaksi</button>
        <button className="btn ghost sm auto" onClick={() => abaikan([...pilih])}><Ikon n="eye-off" />Abaikan</button></div>}
      {!d ? <div className="skel" style={{ height: 200 }} /> : !d.item.length ? <div className="empty"><Ikon n="landmark" />{f.status === 'baru' ? 'Semua mutasi sudah dicocokkan. 🎉' : 'Tidak ada mutasi pada filter ini.'}</div> : (
        <div className="tblwrap"><table><thead><tr>
          {kelola && f.status === 'baru' && <th style={{ width: 1 }}><input type="checkbox" checked={pilih.size === baru.length && baru.length > 0} onChange={(e) => setPilih(e.target.checked ? new Set(baru.map((x) => x.id)) : new Set())} /></th>}
          <th>Waktu</th><th>Keterangan</th><th style={{ textAlign: 'right' }}>Masuk</th><th style={{ textAlign: 'right' }}>Keluar</th><th>Status</th><th /></tr></thead><tbody>
          {d.item.map((m) => (
            <tr key={m.id}>
              {kelola && f.status === 'baru' && <td><input type="checkbox" checked={pilih.has(m.id)} onChange={(e) => setPilih((x) => { const b = new Set(x); if (e.target.checked) b.add(m.id); else b.delete(m.id); return b; })} /></td>}
              <td style={{ whiteSpace: 'nowrap' }}>{tglPendek(m.tanggal)}<div className="tiny muted">{m.waktu.slice(11, 16)} · {m.rekening}</div></td>
              <td style={{ minWidth: 200, wordBreak: 'break-word' }}>{m.keterangan || '—'}{m.referensi && <div className="tiny muted">Ref {m.referensi}</div>}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} className="hijau-teks">{m.kredit ? rupiah(m.kredit) : ''}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} className="red-teks">{m.debit ? rupiah(m.debit) : ''}</td>
              <td style={{ minWidth: 130 }}>{m.status === 'cocok' ? <><span className="badge b-green">Cocok{m.cocokOleh === 'otomatis' ? ' (otomatis)' : ''}</span><div className="tiny muted">{m.cocokLabel}</div></>
                : m.status === 'diabaikan' ? <><span className="badge b-gray">Diabaikan</span>{m.catatan && <div className="tiny muted">{m.catatan}</div>}</> : <span className="badge b-amber">Belum</span>}</td>
              <td style={{ width: 1, whiteSpace: 'nowrap' }}>{kelola && (m.status === 'baru'
                ? <button className="btn sm auto" onClick={() => bukaSheet(<Cocokkan m={m} kat={kat} selesai={segar} />)}>Proses</button>
                : <button className="btn ghost sm auto" onClick={() => lepas(m)} title="Kembalikan ke belum dicocokkan"><Ikon n="undo-2" /></button>)}</td>
            </tr>))}
        </tbody></table></div>)}
    </div>
  </>);
}

/* proses satu mutasi: pilih saran pencocokan, atau catat sebagai transaksi baru, atau abaikan */
function Cocokkan({ m, kat, selesai }: { m: Mut; kat: Kat[]; selesai: () => void }) {
  const { tutupSheet, toast, galat } = useAplikasi();
  const [saran, setSaran] = useState<{ jenis: 'transaksi' | 'tagihan'; id: number; label: string; tanggal: string | null; nominal: number; skor: number }[] | null>(null);
  useEffect(() => { api<{ saran: typeof saran }>('mut_saran', { id: m.id }, true).then((r) => setSaran(r.saran)).catch(galat); }, [m.id, galat]);
  const cocok = (s: { jenis: string; id: number }) => api<{ pesan: string }>('mut_cocokkan', { id: m.id, jenis: s.jenis, targetId: s.id }).then((r) => { toast(r.pesan); tutupSheet(); selesai(); }).catch(galat);
  const masuk = m.kredit > 0;
  return (<>
    <h3><Ikon n="landmark" />Proses mutasi</h3>
    <div className="kv"><span>{tglJam(m.waktu)} · {m.rekening}</span><b className={masuk ? 'hijau-teks' : 'red-teks'}>{masuk ? '+' : '−'}{rupiah(masuk ? m.kredit : m.debit)}</b></div>
    <div className="tiny" style={{ wordBreak: 'break-word' }}>{m.keterangan}{m.referensi && ` · Ref ${m.referensi}`}</div>
    <h4 style={{ margin: '14px 0 6px' }}>Saran pencocokan</h4>
    {!saran ? <div className="skel" style={{ height: 60 }} /> : !saran.length ? <div className="tiny muted">Tidak ada {masuk ? 'tagihan / transaksi masuk' : 'pencairan / transaksi keluar'} dengan nominal yang sama di sekitar tanggal ini.</div>
      : saran.map((s) => <div key={s.jenis + s.id} className="kv"><span style={{ minWidth: 0 }}><b>{s.jenis === 'tagihan' ? 'Tagihan' : 'Transaksi'}</b> · {s.label}<div className="tiny muted">{s.tanggal ? tglPendek(s.tanggal) : 'tanpa tanggal'} · kecocokan {s.skor}%</div></span>
        <button className="btn sm auto" onClick={() => cocok(s)}><Ikon n="check" />Cocokkan</button></div>)}
    <h4 style={{ margin: '16px 0 6px' }}>Atau catat sebagai transaksi baru</h4>
    <FormCatat ids={[m.id]} kat={kat} masuk={masuk} selesai={selesai} sematkan />
  </>);
}

function FormCatat({ ids, kat, masuk, selesai, sematkan }: { ids: number[]; kat: Kat[]; masuk: boolean; selesai: () => void; sematkan?: boolean }) {
  const { tutupSheet, toast, galat } = useAplikasi();
  const [k, setK] = useState(0), [ket, setKet] = useState('');
  const simpan = () => api<{ pesan: string }>('mut_catat', { ids, kategoriId: k, keterangan: ket }).then((r) => { toast(r.pesan); tutupSheet(); selesai(); }).catch(galat);
  return (<>
    {!sematkan && <h3><Ikon n="check" />Catat {ids.length} mutasi sebagai transaksi</h3>}
    <label style={sematkan ? { marginTop: 0 } : undefined}>Kategori</label>
    <select value={k} onChange={(e) => setK(+e.target.value)}><option value={0}>— tanpa kategori —</option>
      {kat.filter((x) => x.aktif && (x.arah === 'keduanya' || x.arah === (masuk ? 'masuk' : 'keluar'))).map((x) => <option key={x.id} value={x.id}>{x.nama}</option>)}</select>
    <label>Keterangan <span className="tiny muted">(kosongkan untuk memakai keterangan mutasi)</span></label>
    <input value={ket} onChange={(e) => setKet(e.target.value)} placeholder={masuk ? 'mis. Pendaftaran JSO Sumut' : 'mis. Biaya admin bank'} />
    <button className="btn" style={{ marginTop: 12 }} onClick={simpan}><Ikon n="check" />Catat transaksi</button>
  </>);
}
