'use client';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useAplikasi, type Me } from '@/components/Aplikasi';
import { Ikon } from '@/components/Ikon';
import { api } from '@/lib/klien/api';
import { salam } from '@/lib/klien/format';

export function FormMasuk() {
  const { settings, setMe } = useAplikasi();
  const router = useRouter();
  const [v, setV] = useState({ username: '', password: '' }), [lihat, setLihat] = useState(false);
  const [salah, setSalah] = useState(''), [proses, setProses] = useState(false);
  const masuk = async (e: FormEvent) => {
    e.preventDefault(); setSalah('');
    if (!v.username.trim() || !v.password) { setSalah('Username dan password wajib diisi'); return; }
    setProses(true);
    try {
      const d = await api<{ me: Me }>('login', { username: v.username.trim(), password: v.password });
      setMe(d.me); router.replace('/beranda'); router.refresh();
    } catch (er) { setSalah(er instanceof Error ? er.message : 'Gagal masuk'); setProses(false); }
  };
  return (
    <div id="loginScreen">
      <section className="lg-art">
        <div className="bentuk jauh" aria-hidden="true">
          <span className="b b-cincin s1" /><span className="b b-titik s2" />
          <span className="b b-simbol s3">Σ</span><span className="b b-simbol s4">%</span>
          <span className="b b-simbol s5">Rp</span><span className="b b-simbol s6">±</span>
          <span className="b b-garis-kotak s7" /><span className="b b-plus s8" />
        </div>
        <div className="lg-logo"><img src="/logo-posi.png" alt="POSI" /></div>
        <div className="lg-judul">
          <div className="lg-pita"><Ikon n="landmark" />Finance Information System</div>
          <h1>FINS <span>POSI</span></h1>
          <p>{settings.nama_organisasi || 'Yayasan Pendidikan POSI'} · Pengajuan dana, kas & bank, dan mutasi rekening</p>
        </div>
        <div className="lg-jam" />
      </section>
      <section className="lg-form">
        <div className="lg-box">
          <div className="lg-sapa" suppressHydrationWarning>{salam()}</div>
          <h2>Masuk ke FINS</h2>
          <form className="card lg-card" onSubmit={masuk} noValidate>
            <label style={{ marginTop: 0 }} htmlFor="fUser">Username</label>
            <div className="lg-input"><Ikon n="user" />
              <input id="fUser" value={v.username} onChange={(e) => setV({ ...v, username: e.target.value })} autoCapitalize="off" autoComplete="username" placeholder="username" />
            </div>
            <label htmlFor="fPass">Password</label>
            <div className="lg-input pin-wrap"><Ikon n="lock" />
              <input id="fPass" type={lihat ? 'text' : 'password'} value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} autoComplete="current-password" placeholder="••••••••••" />
              <button type="button" className="pin-lihat" onClick={() => setLihat(!lihat)} aria-label={lihat ? 'Sembunyikan password' : 'Tampilkan password'}><Ikon n={lihat ? 'eye-off' : 'eye'} /></button>
            </div>
            <button className="btn lg-btn" type="submit" disabled={proses}>{proses ? <><span className="spin" /> Masuk…</> : <>Masuk<Ikon n="log-in" /></>}</button>
            {salah && <div className="err" style={{ marginTop: 12 }}>{salah}</div>}
            <div className="center tiny muted" style={{ marginTop: 16 }}>Karyawan mengajukan dana lewat menu <b>Pengajuan Dana</b> di HRIS.</div>
          </form>
          <div className="lg-kaki" suppressHydrationWarning>© {new Date().getFullYear()} {settings.nama_organisasi || 'Yayasan Pendidikan POSI'}</div>
        </div>
      </section>
    </div>
  );
}
