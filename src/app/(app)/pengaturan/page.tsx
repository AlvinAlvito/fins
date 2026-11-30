'use client';
/* Pengaturan FINS: umum (batas persetujuan Direktur, batas LPJ), kategori, pengguna, akun saya, log aktivitas, integrasi HRIS */
import { useCallback, useEffect, useState } from 'react';
import { bisaKelola, isSuper, useAplikasi } from '@/components/Aplikasi';
import { Ikon } from '@/components/Ikon';
import { GantiPassword } from '@/components/GantiPassword';
import { api } from '@/lib/klien/api';
import { rupiah } from '@/lib/klien/format';
import { angkaDariTeks, tglJam } from '@/lib/klien/fins';

type Tab = 'umum' | 'kategori' | 'pengguna' | 'akun' | 'log' | 'integrasi';

export default function Pengaturan() {
  const { me } = useAplikasi();
  const [tab, setTab] = useState<Tab>('akun');
  useEffect(() => { const t = new URLSearchParams(window.location.search).get('tab') as Tab | null; setTab(t ?? (isSuper(me) ? 'umum' : bisaKelola(me) ? 'kategori' : 'akun')); }, [me]);
  const daftar: [Tab, string, string, boolean][] = [['umum', 'sliders-horizontal', 'Umum', isSuper(me)], ['kategori', 'list-checks', 'Kategori', bisaKelola(me)],
    ['pengguna', 'users', 'Pengguna', isSuper(me)], ['akun', 'key-round', 'Akun saya', true], ['log', 'history', 'Log', isSuper(me)], ['integrasi', 'arrow-left-right', 'Integrasi HRIS', isSuper(me)]];
  return (<>
    <div className="seg fins-tab">{daftar.filter((x) => x[3]).map(([k, ic, t]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}><Ikon n={ic} />{t}</button>)}</div>
    {tab === 'umum' && <Umum />}{tab === 'kategori' && <Kategori />}{tab === 'pengguna' && <Pengguna />}
    {tab === 'akun' && <div className="card" style={{ maxWidth: 520 }}><GantiPassword /></div>}{tab === 'log' && <Log />}{tab === 'integrasi' && <Integrasi />}
  </>);
}

function Umum() {
  const { settings, setSettings, toast, galat } = useAplikasi();
  const [v, setV] = useState({ namaOrganisasi: settings.nama_organisasi ?? '', batasDirektur: settings.batas_direktur ?? '0', lpjHari: settings.lpj_hari ?? '7' });
  const simpan = () => api<{ pesan: string }>('pengaturan_simpan', { ...v, batasDirektur: angkaDariTeks(v.batasDirektur) }).then((r) => {
    toast(r.pesan); setSettings({ ...settings, nama_organisasi: v.namaOrganisasi, batas_direktur: String(angkaDariTeks(v.batasDirektur)), lpj_hari: v.lpjHari }); }).catch(galat);
  return (<div className="card" style={{ maxWidth: 620 }}><h3><Ikon n="sliders-horizontal" />Umum</h3>
    <label>Nama organisasi</label><input value={v.namaOrganisasi} onChange={(e) => setV({ ...v, namaOrganisasi: e.target.value })} />
    <label>Batas nominal yang wajib disetujui Direktur</label>
    <input inputMode="numeric" value={Number(angkaDariTeks(v.batasDirektur)).toLocaleString('id-ID')} onChange={(e) => setV({ ...v, batasDirektur: e.target.value })} />
    <div className="tiny muted">Pengajuan dengan total <b>di atas</b> nilai ini menunggu persetujuan Direktur setelah diverifikasi Finance. Isi 0 bila tidak perlu persetujuan Direktur.
      {angkaDariTeks(v.batasDirektur) > 0 && <> Saat ini: di atas {rupiah(angkaDariTeks(v.batasDirektur))}.</>}</div>
    <label>Batas waktu LPJ (hari setelah dicairkan)</label><input type="number" min={1} max={90} value={v.lpjHari} onChange={(e) => setV({ ...v, lpjHari: e.target.value })} />
    <button className="btn" style={{ marginTop: 14 }} onClick={simpan}><Ikon n="check" />Simpan</button>
  </div>);
}

function Kategori() {
  const { toast, galat, tanya } = useAplikasi();
  const [l, setL] = useState<{ id: number; nama: string; arah: string; aktif: boolean }[] | null>(null);
  const muat = useCallback(() => api<NonNullable<typeof l>>('kategori_daftar', {}, true).then(setL).catch(galat), [galat]);
  useEffect(() => { muat(); }, [muat]);
  const simpan = (k: { id?: number; nama: string; arah: string; aktif?: boolean }) => api<{ pesan: string }>('kategori_simpan', k).then((r) => { toast(r.pesan); muat(); }).catch(galat);
  const tambah = async (arah: string) => { const n = await tanya('Nama kategori', '', { judul: arah === 'masuk' ? 'Kategori pemasukan' : 'Kategori biaya', wajib: true }); if (n) simpan({ nama: n, arah }); };
  return (<div className="card" style={{ maxWidth: 720 }}><div className="fins-kepala" style={{ padding: 0, border: 0, margin: 0 }}><h3 style={{ margin: 0 }}><Ikon n="list-checks" />Kategori</h3>
    <div className="row" style={{ flex: '0 0 auto' }}><button className="btn ghost sm auto" onClick={() => tambah('keluar')}><Ikon n="plus" />Biaya</button><button className="btn ghost sm auto" onClick={() => tambah('masuk')}><Ikon n="plus" />Pemasukan</button></div></div>
    {!l ? <div className="skel" style={{ height: 160 }} /> : l.map((k) => <div key={k.id} className={'kv' + (k.aktif ? '' : ' redup')}>
      <span>{k.nama} <span className="tiny muted">· {k.arah === 'masuk' ? 'pemasukan' : k.arah === 'keluar' ? 'biaya' : 'keduanya'}</span></span>
      <span className="row" style={{ gap: 4, flex: '0 0 auto' }}>
        <button className="btn ghost sm auto" onClick={async () => { const n = await tanya('Nama kategori', k.nama, { judul: 'Ubah kategori', wajib: true }); if (n) simpan({ ...k, nama: n }); }}><Ikon n="pencil" /></button>
        <button className="btn ghost sm auto" onClick={() => simpan({ ...k, aktif: !k.aktif })}>{k.aktif ? 'Nonaktifkan' : 'Aktifkan'}</button></span></div>)}
  </div>);
}

type Pg = { id: number; username: string; nama: string; email: string; peran: string; peranLabel: string; aktif: boolean; loginTerakhir: string | null };
function Pengguna() {
  const { me, toast, galat, bukaSheet, tanya } = useAplikasi();
  const [l, setL] = useState<Pg[] | null>(null);
  const muat = useCallback(() => api<Pg[]>('pengguna_daftar', {}, true).then(setL).catch(galat), [galat]);
  useEffect(() => { muat(); }, [muat]);
  const reset = async (u: Pg) => {
    const p = await tanya(`Password sementara untuk ${u.username} (min. 10 karakter, huruf & angka)`, '', { judul: 'Reset password', wajib: true });
    if (p) api<{ pesan: string }>('pengguna_reset', { id: u.id, password: p }).then((r) => toast(r.pesan)).catch(galat);
  };
  return (<div className="card"><div className="fins-kepala" style={{ padding: 0, border: 0, margin: 0 }}><h3 style={{ margin: 0 }}><Ikon n="users" />Pengguna FINS</h3>
    <button className="btn sm auto" onClick={() => bukaSheet(<FormPengguna u={null} selesai={muat} />)}><Ikon n="plus" />Pengguna</button></div>
    <div className="tiny muted" style={{ margin: '6px 0 10px' }}>Peran: <b>Super Admin</b> (semua), <b>Finance</b> (verifikasi, pencairan, kas, mutasi), <b>Direktur</b> (persetujuan nominal besar), <b>Viewer</b> (hanya melihat).</div>
    {!l ? <div className="skel" style={{ height: 120 }} /> : <div className="tblwrap"><table><thead><tr><th>Nama</th><th>Username</th><th>Peran</th><th>Login terakhir</th><th /></tr></thead><tbody>
      {l.map((u) => <tr key={u.id} className={u.aktif ? '' : 'redup'}><td><b>{u.nama}</b>{u.email && <div className="tiny muted">{u.email}</div>}</td><td>{u.username}</td>
        <td><span className="badge b-blue">{u.peranLabel}</span>{!u.aktif && <span className="badge b-gray" style={{ marginLeft: 4 }}>nonaktif</span>}</td><td className="tiny">{tglJam(u.loginTerakhir)}</td>
        <td style={{ whiteSpace: 'nowrap', width: 1 }}><button className="btn ghost sm auto" onClick={() => bukaSheet(<FormPengguna u={u} selesai={muat} />)}><Ikon n="pencil" /></button>
          {u.id !== me?.id && <button className="btn ghost sm auto" onClick={() => reset(u)} title="Reset password"><Ikon n="key-round" /></button>}</td></tr>)}
    </tbody></table></div>}
  </div>);
}
function FormPengguna({ u, selesai }: { u: Pg | null; selesai: () => void }) {
  const { tutupSheet, toast, galat } = useAplikasi();
  const [v, setV] = useState({ nama: u?.nama ?? '', username: u?.username ?? '', email: u?.email ?? '', peran: u?.peran ?? 'finance', aktif: u?.aktif ?? true, password: '' });
  const simpan = () => api<{ pesan: string }>('pengguna_simpan', { id: u?.id ?? 0, ...v }).then((r) => { toast(r.pesan); tutupSheet(); selesai(); }).catch(galat);
  return (<>
    <h3><Ikon n="user" />{u ? 'Ubah' : 'Tambah'} pengguna</h3>
    <label style={{ marginTop: 0 }}>Nama</label><input value={v.nama} onChange={(e) => setV({ ...v, nama: e.target.value })} />
    <div className="row"><div><label>Username</label><input value={v.username} onChange={(e) => setV({ ...v, username: e.target.value.toLowerCase() })} autoCapitalize="off" /></div>
      <div><label>Peran</label><select value={v.peran} onChange={(e) => setV({ ...v, peran: e.target.value })}>
        <option value="finance">Finance</option><option value="direktur">Direktur</option><option value="viewer">Viewer</option><option value="superadmin">Super Admin</option></select></div></div>
    <label>Email <span className="tiny muted">(opsional)</span></label><input type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />
    {!u && <><label>Password sementara <span className="tiny muted">(min. 10 karakter, huruf & angka; wajib diganti saat login pertama)</span></label>
      <input value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} /></>}
    {u && <label className="fins-cek"><input type="checkbox" checked={v.aktif} onChange={(e) => setV({ ...v, aktif: e.target.checked })} />Akun aktif</label>}
    <button className="btn" style={{ marginTop: 14 }} onClick={simpan}><Ikon n="check" />Simpan</button>
  </>);
}

function Log() {
  const { galat } = useAplikasi();
  const [cari, setCari] = useState(''), [l, setL] = useState<{ id: number; oleh: string; aksi: string; objek: string; objekId: number | null; keterangan: string; ip: string; waktu: string }[] | null>(null);
  useEffect(() => { const t = setTimeout(() => api<NonNullable<typeof l>>('log_daftar', { cari }, true).then(setL).catch(galat), 300); return () => clearTimeout(t); }, [cari, galat]);
  return (<div className="card"><h3><Ikon n="history" />Log aktivitas</h3>
    <input placeholder="Cari pengguna, aksi, keterangan…" value={cari} onChange={(e) => setCari(e.target.value)} />
    {!l ? <div className="skel" style={{ height: 160, marginTop: 10 }} /> : <div className="tblwrap" style={{ marginTop: 10 }}><table><thead><tr><th>Waktu</th><th>Pengguna</th><th>Aksi</th><th>Keterangan</th></tr></thead><tbody>
      {l.map((x) => <tr key={x.id}><td className="tiny" style={{ whiteSpace: 'nowrap' }}>{tglJam(x.waktu)}</td><td>{x.oleh}</td><td>{x.aksi}{x.objekId ? <span className="tiny muted"> #{x.objekId}</span> : null}</td><td className="tiny">{x.keterangan}</td></tr>)}
    </tbody></table></div>}
  </div>);
}

function Integrasi() {
  const { toast, galat } = useAplikasi();
  const [d, setD] = useState<{ antri: number; gagal: number; terkirim: number; terakhir: string | null; tertunda: { jenis: string; kunci: string; percobaan: number; galat: string; kirim_berikut: string }[]; hrisUrl: string; siap: boolean } | null>(null);
  const muat = useCallback(() => api<NonNullable<typeof d>>('integrasi_status', {}, true).then(setD).catch(galat), [galat]);
  useEffect(() => { muat(); }, [muat]);
  if (!d) return <div className="card"><div className="skel" style={{ height: 120 }} /></div>;
  return (<div className="card" style={{ maxWidth: 760 }}><h3><Ikon n="arrow-left-right" />Integrasi HRIS</h3>
    <div className="kv"><span>Alamat HRIS</span><b>{d.hrisUrl || '— belum diisi —'}</b></div>
    <div className="kv"><span>Kunci rahasia</span>{d.siap ? <span className="badge b-green">terpasang</span> : <span className="badge b-red">belum diisi</span>}</div>
    <div className="kv"><span>Pesan terkirim</span><b>{d.terkirim}</b></div>
    <div className="kv"><span>Menunggu dikirim ulang</span><b>{d.antri}</b></div>
    <div className="kv"><span>Terakhir terkirim</span><span>{tglJam(d.terakhir)}</span></div>
    {d.tertunda.length > 0 && <><h4>Tertunda</h4>{d.tertunda.map((x) => <div key={x.kunci} className="kv"><span className="tiny">{x.jenis} · {x.kunci}<div className="red-teks">{x.galat}</div></span><span className="tiny">{x.percobaan}× · berikut {tglJam(x.kirim_berikut)}</span></div>)}
      <button className="btn ghost" style={{ marginTop: 10 }} onClick={() => api<{ pesan: string }>('integrasi_kirim_ulang', {}).then((r) => { toast(r.pesan); muat(); }).catch(galat)}><Ikon n="repeat" />Kirim ulang sekarang</button></>}
  </div>);
}
