'use client';
/* Kas & Bank: rekening + saldo, daftar transaksi, transaksi manual, pindah antar-rekening */
import { useCallback, useEffect, useRef, useState } from 'react';
import { bisaKelola, useAplikasi } from '@/components/Aplikasi';
import { Ikon } from '@/components/Ikon';
import { api } from '@/lib/klien/api';
import { rupiah, tglPendek, todayStr } from '@/lib/klien/format';
import { angkaDariTeks } from '@/lib/klien/fins';

type Rek = { id: number; jenis: 'bank' | 'kas'; nama: string; bank: string; nomor: string; atasNama: string; saldoAwal: number; tglSaldoAwal: string; aktif: boolean;
  saldo: number; saldoBank: number | null; mutasiTerakhir: string | null; mutasiBaru: number };
type Trx = { id: number; rekening: string; tanggal: string; arah: 'masuk' | 'keluar'; nominal: number; keterangan: string; kategori: string; sumber: string; pdNomor: string; mutasiId: number | null; batal: boolean; batalAlasan: string; oleh: string };
type Kat = { id: number; nama: string; arah: string; aktif: boolean };
const awalBulan = () => todayStr().slice(0, 8) + '01';

export default function Kas() {
  const { me, galat, bukaSheet, tanya, toast } = useAplikasi();
  const [rek, setRek] = useState<Rek[] | null>(null), [kat, setKat] = useState<Kat[]>([]);
  const [f, setF] = useState({ rekeningId: 0, dari: awalBulan(), sampai: todayStr(), arah: '', kategoriId: 0, cari: '' });
  const [trx, setTrx] = useState<{ item: Trx[]; ringkas: { masuk: number; keluar: number; jumlah: number } } | null>(null);
  const muatRek = useCallback(() => api<Rek[]>('rek_daftar', {}, true).then(setRek).catch(galat), [galat]);
  const urut = useRef(0);
  const muatTrx = useCallback(() => { const n = ++urut.current; return api<typeof trx>('trx_daftar', f, true).then((x) => { if (n === urut.current) setTrx(x); }).catch(galat); }, [f, galat]);
  useEffect(() => { muatRek(); api<Kat[]>('kategori_daftar', {}, true).then(setKat).catch(() => {}); }, [muatRek]);
  useEffect(() => { muatTrx(); }, [muatTrx]);
  const segar = () => { muatRek(); muatTrx(); };
  const kelola = bisaKelola(me);
  const batal = async (t: Trx) => {
    const a = await tanya('Alasan pembatalan', '', { judul: 'Batalkan transaksi', wajib: true });
    if (!a) return;
    api<{ pesan: string }>('trx_batal', { id: t.id, alasan: a }).then((r) => { toast(r.pesan); segar(); }).catch(galat);
  };
  return (<>
    <div className="card fins-kepala"><div><h3 style={{ margin: 0 }}><Ikon n="wallet" />Rekening & kas</h3>
      <div className="tiny muted">Saldo = saldo awal + transaksi. Transaksi pencairan tercatat otomatis; mutasi bank bisa dicatat dari menu Mutasi Bank.</div></div>
      {kelola && <div className="row" style={{ flex: '0 0 auto' }}>
        <button className="btn ghost sm auto" onClick={() => bukaSheet(<FormTrx rek={rek ?? []} kat={kat} selesai={segar} />)}><Ikon n="plus" />Transaksi</button>
        <button className="btn sm auto" onClick={() => bukaSheet(<FormRek r={null} selesai={segar} />)}><Ikon n="plus" />Rekening</button></div>}
    </div>
    {!rek ? <div className="card"><div className="skel" style={{ height: 120 }} /></div> : !rek.length ? <div className="card"><div className="empty"><Ikon n="wallet" />Belum ada rekening. Tambahkan rekening Mandiri dan kas kecil beserta saldo awalnya.</div></div> : (
      <div className="fins-rek">{rek.map((r) => (
        <button key={r.id} type="button" className={'card fins-rek-item' + (f.rekeningId === r.id ? ' on' : '') + (r.aktif ? '' : ' redup')} onClick={() => setF({ ...f, rekeningId: f.rekeningId === r.id ? 0 : r.id })}>
          <div className="fins-rek-atas"><Ikon n={r.jenis === 'kas' ? 'wallet' : 'landmark'} /><b>{r.nama}</b>
            {kelola && <span className="fins-ubah" role="button" onClick={(e) => { e.stopPropagation(); bukaSheet(<FormRek r={r} selesai={segar} />); }}><Ikon n="pencil" /></span>}</div>
          <div className="tiny muted">{[r.bank, r.nomor, r.atasNama].filter(Boolean).join(' · ') || (r.jenis === 'kas' ? 'Kas tunai' : '')}</div>
          <div className="fins-saldo">{rupiah(r.saldo)}</div>
          {r.saldoBank != null && <div className={'tiny ' + (Math.abs(r.saldoBank - r.saldo) >= 1 ? 'red-teks' : 'muted')}>Saldo di mutasi bank: {rupiah(r.saldoBank)}{Math.abs(r.saldoBank - r.saldo) >= 1 && ' (selisih — ada mutasi belum dicatat?)'}</div>}
          {r.mutasiBaru > 0 && <span className="badge b-amber">{r.mutasiBaru} mutasi belum dicocokkan</span>}
        </button>))}</div>)}
    <div className="card">
      <div className="fins-filter">
        <input placeholder="Cari keterangan…" value={f.cari} onChange={(e) => setF({ ...f, cari: e.target.value })} />
        <input type="date" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} />
        <input type="date" value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} />
        <select value={f.arah} onChange={(e) => setF({ ...f, arah: e.target.value })}><option value="">Masuk & keluar</option><option value="masuk">Masuk</option><option value="keluar">Keluar</option></select>
        <select value={f.kategoriId} onChange={(e) => setF({ ...f, kategoriId: +e.target.value })}><option value={0}>Semua kategori</option>{kat.map((k) => <option key={k.id} value={k.id}>{k.nama}</option>)}</select>
      </div>
      {trx && <div className="fins-ringkas"><span>Masuk <b className="hijau-teks">{rupiah(trx.ringkas.masuk)}</b></span><span>Keluar <b className="red-teks">{rupiah(trx.ringkas.keluar)}</b></span>
        <span>Bersih <b>{rupiah(trx.ringkas.masuk - trx.ringkas.keluar)}</b></span><span className="muted">{trx.ringkas.jumlah} transaksi</span></div>}
      {!trx ? <div className="skel" style={{ height: 160 }} /> : !trx.item.length ? <div className="empty">Tidak ada transaksi pada periode ini.</div> : (
        <div className="tblwrap"><table><thead><tr><th>Tanggal</th><th>Keterangan</th><th>Rekening</th><th style={{ textAlign: 'right' }}>Masuk</th><th style={{ textAlign: 'right' }}>Keluar</th><th /></tr></thead><tbody>
          {trx.item.map((t) => (
            <tr key={t.id} className={t.batal ? 'redup' : ''}>
              <td style={{ whiteSpace: 'nowrap' }}>{tglPendek(t.tanggal)}</td>
              <td style={{ minWidth: 200 }}>{t.keterangan}<div className="tiny muted">{[t.kategori, t.sumber === 'pencairan' ? 'pencairan ' + t.pdNomor : t.sumber === 'mutasi' ? 'dari mutasi bank' : t.sumber === 'lpj' ? 'pengembalian LPJ' : 'manual',
                t.mutasiId && t.sumber !== 'mutasi' ? '✓ cocok mutasi' : '', t.batal ? 'DIBATALKAN: ' + t.batalAlasan : ''].filter(Boolean).join(' · ')}</div></td>
              <td>{t.rekening}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} className="hijau-teks">{t.arah === 'masuk' ? rupiah(t.nominal) : ''}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} className="red-teks">{t.arah === 'keluar' ? rupiah(t.nominal) : ''}</td>
              <td style={{ width: 1 }}>{kelola && !t.batal && t.sumber !== 'pencairan' && <button className="btn ghost sm auto" onClick={() => batal(t)} title="Batalkan"><Ikon n="x" /></button>}</td>
            </tr>))}
        </tbody></table></div>)}
    </div>
  </>);
}

function FormRek({ r, selesai }: { r: Rek | null; selesai: () => void }) {
  const { tutupSheet, toast, galat } = useAplikasi();
  const [v, setV] = useState({ jenis: r?.jenis ?? 'bank', nama: r?.nama ?? '', bank: r?.bank ?? 'Mandiri', nomor: r?.nomor ?? '', atasNama: r?.atasNama ?? 'Yayasan Pendidikan POSI',
    saldoAwal: String(r?.saldoAwal ?? 0), tglSaldoAwal: r?.tglSaldoAwal ?? todayStr(), aktif: r?.aktif ?? true });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const simpan = () => api<{ pesan: string }>('rek_simpan', { id: r?.id ?? 0, ...v, saldoAwal: angkaDariTeks(v.saldoAwal) * (String(v.saldoAwal).trim().startsWith('-') ? -1 : 1) })
    .then((x) => { toast(x.pesan); tutupSheet(); selesai(); }).catch(galat);
  return (<>
    <h3><Ikon n="landmark" />{r ? 'Ubah' : 'Tambah'} rekening</h3>
    <div className="seg" style={{ margin: 0 }}>{([['bank', 'Rekening bank'], ['kas', 'Kas tunai']] as const).map(([k, t]) => <button key={k} type="button" className={v.jenis === k ? 'on' : ''} onClick={() => setV({ ...v, jenis: k })}>{t}</button>)}</div>
    <label>Nama *</label><input value={v.nama} onChange={set('nama')} placeholder={v.jenis === 'bank' ? 'mis. Mandiri Operasional' : 'mis. Kas Kecil Kantor'} />
    {v.jenis === 'bank' && <div className="row"><div><label>Bank</label><input value={v.bank} onChange={set('bank')} /></div><div><label>Nomor rekening</label><input value={v.nomor} onChange={set('nomor')} /></div></div>}
    {v.jenis === 'bank' && <><label>Atas nama</label><input value={v.atasNama} onChange={set('atasNama')} /></>}
    <div className="row"><div><label>Saldo awal</label><input inputMode="numeric" value={v.saldoAwal} onChange={set('saldoAwal')} /></div>
      <div><label>Per tanggal</label><input type="date" value={v.tglSaldoAwal} onChange={set('tglSaldoAwal')} /></div></div>
    <div className="tiny muted" style={{ marginTop: 4 }}>Isi saldo sesuai rekening koran / hitungan kas pada tanggal tersebut. Transaksi sebelum tanggal ini tidak dihitung.</div>
    {r && <label className="fins-cek"><input type="checkbox" checked={v.aktif} onChange={(e) => setV({ ...v, aktif: e.target.checked })} />Rekening aktif</label>}
    <button className="btn" style={{ marginTop: 14 }} onClick={simpan}><Ikon n="check" />Simpan</button>
  </>);
}

function FormTrx({ rek, kat, selesai }: { rek: Rek[]; kat: Kat[]; selesai: () => void }) {
  const { tutupSheet, toast, galat } = useAplikasi();
  const aktif = rek.filter((r) => r.aktif);
  const [v, setV] = useState({ rekeningId: aktif[0]?.id ?? 0, tanggal: todayStr(), arah: 'keluar', nominal: '', keterangan: '', kategoriId: 0, tujuanId: 0, pindah: false });
  const simpan = () => api<{ pesan: string }>('trx_simpan', { ...v, nominal: angkaDariTeks(v.nominal), tujuanId: v.pindah ? v.tujuanId : 0 })
    .then((x) => { toast(x.pesan); tutupSheet(); selesai(); }).catch(galat);
  return (<>
    <h3><Ikon n="wallet" />Catat transaksi</h3>
    <div className="seg" style={{ margin: 0 }}>{([['keluar', 'Uang keluar'], ['masuk', 'Uang masuk']] as const).map(([k, t]) => <button key={k} type="button" className={v.arah === k ? 'on' : ''} onClick={() => setV({ ...v, arah: k })}>{t}</button>)}</div>
    <div className="row"><div><label>Rekening</label><select value={v.rekeningId} onChange={(e) => setV({ ...v, rekeningId: +e.target.value })}>{aktif.map((r) => <option key={r.id} value={r.id}>{r.nama}</option>)}</select></div>
      <div><label>Tanggal</label><input type="date" value={v.tanggal} max={todayStr()} onChange={(e) => setV({ ...v, tanggal: e.target.value })} /></div></div>
    <label>Nominal</label><input inputMode="numeric" value={v.nominal ? Number(angkaDariTeks(v.nominal)).toLocaleString('id-ID') : ''} onChange={(e) => setV({ ...v, nominal: e.target.value })} placeholder="0" />
    <label>Keterangan</label><input value={v.keterangan} onChange={(e) => setV({ ...v, keterangan: e.target.value })} placeholder="mis. Biaya admin bank November" />
    <label>Kategori</label><select value={v.kategoriId} onChange={(e) => setV({ ...v, kategoriId: +e.target.value })}><option value={0}>— tanpa kategori —</option>
      {kat.filter((k) => k.aktif && (k.arah === 'keduanya' || k.arah === v.arah)).map((k) => <option key={k.id} value={k.id}>{k.nama}</option>)}</select>
    <label className="fins-cek"><input type="checkbox" checked={v.pindah} onChange={(e) => setV({ ...v, pindah: e.target.checked })} />Pindah dana antar-rekening (mis. tarik tunai ke kas kecil)</label>
    {v.pindah && <><label>{v.arah === 'keluar' ? 'Ke rekening' : 'Dari rekening'}</label><select value={v.tujuanId} onChange={(e) => setV({ ...v, tujuanId: +e.target.value })}><option value={0}>— pilih —</option>
      {aktif.filter((r) => r.id !== v.rekeningId).map((r) => <option key={r.id} value={r.id}>{r.nama}</option>)}</select></>}
    <button className="btn" style={{ marginTop: 14 }} onClick={simpan}><Ikon n="check" />Simpan</button>
  </>);
}
