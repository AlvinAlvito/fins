'use client';
/* Kerangka FINS: sidebar, topbar, menu bawah HP. Memakai gaya dasar yang sama dengan HRIS agar terasa satu keluarga. */
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, pantauSibuk } from '@/lib/klien/api';
import { bisaKelola, isSuper, useAplikasi, type Me } from './Aplikasi';
import { Ikon } from './Ikon';
import { GantiPassword } from './GantiPassword';

type Penanda = 'pengajuan' | 'mutasi' | 'refund' | 'cashback';
type ItemNav = { k: string; href: string; t: string; ic: string; g: string; s: (m: Me) => boolean; cnt?: Penanda };
export const NAV: ItemNav[] = [
  { k: 'beranda', href: '/beranda', t: 'Beranda', ic: 'layout-dashboard', g: 'Utama', s: () => true },
  { k: 'ai', href: '/asisten', t: 'AI Asisten', ic: 'sparkles', g: 'Utama', s: () => true },
  { k: 'pd', href: '/pengajuan', t: 'Pengajuan Dana', ic: 'hand-coins', g: 'Pengajuan', s: () => true, cnt: 'pengajuan' },
  { k: 'refund', href: '/refund', t: 'Pengajuan Refund', ic: 'undo-2', g: 'Pengajuan', s: () => true, cnt: 'refund' },
  { k: 'cashback', href: '/cashback', t: 'Pengajuan Cashback', ic: 'banknote', g: 'Pengajuan', s: () => true, cnt: 'cashback' },
  { k: 'kompetisi', href: '/kompetisi', t: 'Data Kompetisi', ic: 'trophy', g: 'Pengajuan', s: () => true },
  { k: 'kas', href: '/kas', t: 'Kas & Bank', ic: 'wallet', g: 'Keuangan', s: () => true },
  { k: 'mutasi', href: '/mutasi', t: 'Mutasi Bank', ic: 'landmark', g: 'Keuangan', s: () => true, cnt: 'mutasi' },
  { k: 'tagihan', href: '/tagihan', t: 'Tagihan Masuk', ic: 'receipt', g: 'Keuangan', s: () => true },
  { k: 'set', href: '/pengaturan', t: 'Pengaturan', ic: 'settings', g: 'Sistem', s: (m) => isSuper(m) || bisaKelola(m) },
];
/* kata kunci tambahan agar menu mudah dicari dengan istilah sehari-hari */
const KATA_MENU: Record<string, string> = {
  beranda: 'ringkasan dashboard', ai: 'asisten tanya chat analisis', pd: 'dana pencairan lpj verifikasi anggaran', refund: 'pengembalian uang peserta pemohon',
  cashback: 'sekolah guru potongan peserta kompetisi', kompetisi: 'lomba olimpiade event online offline jadwal pelaksanaan', kas: 'saldo rekening transaksi kas kecil', mutasi: 'bank mandiri rekening koran cocokkan csv',
  tagihan: 'pembayaran pendaftaran piutang masuk', set: 'setting pengguna kategori batas direktur log',
};
const normal = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const aktifUntuk = (path: string) => [...NAV].sort((a, b) => b.href.length - a.href.length).find((n) => path === n.href || path.startsWith(n.href + '/'));

export function Shell({ children }: { children: ReactNode }) {
  const { me, inbox, yakin, setMe, terapkanMode } = useAplikasi();
  const path = usePathname(), router = useRouter();
  const [laci, setLaci] = useState(false), [mini, setMini] = useState(false), [sibuk, setSibuk] = useState(0), [gelap, setGelap] = useState(false);
  const [cari, setCari] = useState(''), kotakCari = useRef<HTMLInputElement>(null);
  /* Ctrl+K atau "/" untuk mencari menu */
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const ketik = e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !ketik)) {
        if (!kotakCari.current || kotakCari.current.offsetParent === null) return;
        e.preventDefault(); kotakCari.current.focus(); kotakCari.current.select();
      }
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, []);
  useEffect(() => pantauSibuk(setSibuk), []);
  useEffect(() => { try { setMini(localStorage.getItem('fins.sidebar') === 'mini'); terapkanMode(localStorage.getItem('fins.mode') || 'auto'); } catch { /* */ } setGelap(document.documentElement.getAttribute('data-mode') === 'gelap'); }, [terapkanMode]);
  useEffect(() => { setLaci(false); setCari(''); window.scrollTo(0, 0); }, [path]);
  useEffect(() => { document.body.classList.toggle('drawer', laci); }, [laci]);
  useEffect(() => { document.body.classList.toggle('sidebar-mini', mini); }, [mini]);
  if (!me) return null;
  if (me.wajibGanti) return <div className="fins-wajib"><div className="card"><GantiPassword wajib /></div></div>;

  const aktif = aktifUntuk(path), vis = NAV.filter((n) => n.s(me));
  const cnt = (c?: Penanda) => (c ? inbox[c] ?? 0 : 0);
  const kata = normal(cari.trim()).split(/\s+/).filter(Boolean);
  const hasilCari = kata.length ? vis.filter((n) => { const teks = normal(`${n.t} ${n.g} ${KATA_MENU[n.k] ?? ''}`); return kata.every((k) => teks.includes(k)); }) : vis;
  const aturMini = () => { const v = !mini; setMini(v); try { localStorage.setItem('fins.sidebar', v ? 'mini' : ''); } catch { /* */ } };
  const gantiMode = () => { const g = !gelap; terapkanMode(g ? 'gelap' : 'terang'); setGelap(g); };
  const keluar = async () => {
    if (!(await yakin('Keluar dari FINS?', '', { ya: 'Keluar' }))) return;
    await api('logout', {}, true).catch(() => {});
    setMe(null); router.replace('/masuk');
  };
  let grup = '';
  const bawah = ['beranda', 'pd', 'kas', 'mutasi'].map((k) => vis.find((n) => n.k === k)).filter(Boolean) as ItemNav[];
  return (
    <div className="shell">
      <div id="loader" className={sibuk ? '' : 'hidden'} />
      <aside id="sidebar">
        <div className="brand">
          <div className="logo"><img src="/logo-posi.png" alt="POSI" /></div>
          <div className="sl">FINS · Finance</div>
        </div>
        <div className="nav-cari">
          <Ikon n="search" />
          <input ref={kotakCari} value={cari} onChange={(e) => setCari(e.target.value)} placeholder="Cari menu…" aria-label="Cari menu"
            onKeyDown={(e) => {
              if (e.key === 'Escape') { setCari(''); e.currentTarget.blur(); }
              if (e.key === 'Enter' && kata.length && hasilCari[0]) { router.push(hasilCari[0].href); setCari(''); e.currentTarget.blur(); }
            }} />
          {cari ? <button type="button" onClick={() => { setCari(''); kotakCari.current?.focus(); }} aria-label="Hapus pencarian"><Ikon n="x" /></button> : <kbd>Ctrl K</kbd>}
        </div>
        <nav id="sideNav">
          {kata.length > 0 && !hasilCari.length && <div className="nav-kosong">Menu "{cari}" tidak ditemukan</div>}
          {hasilCari.map((n) => {
            const kepala = n.g !== grup ? <div className="ngrp">{(grup = n.g)}</div> : null;
            const c = cnt(n.cnt);
            return (<div key={n.k} style={{ display: 'contents' }}>{kepala}
              <Link href={n.href} className={'nitem' + (aktif?.k === n.k ? ' on' : '')} title={n.t}><Ikon n={n.ic} /><span>{n.t}</span>{c > 0 && <span className="cnt">{c > 99 ? '99+' : c}</span>}</Link></div>);
          })}
        </nav>
        <div className="sidefoot">
          <Link href="/pengaturan?tab=akun" className="me">
            <span className="fins-av">{me.nama.split(' ').map((x) => x[0]).slice(0, 2).join('').toUpperCase()}</span>
            <div style={{ minWidth: 0, flex: 1 }}><div className="nm">{me.nama}</div><div className="rl">{me.peranLabel} · {me.username}</div></div>
            <button className="tbtn" style={{ width: 36, height: 36 }} title="Keluar" onClick={(e) => { e.preventDefault(); void keluar(); }}><Ikon n="log-out" /></button>
          </Link>
        </div>
      </aside>
      <div id="scrim" onClick={() => setLaci(false)} />
      <div className="main">
        <header className="topbar">
          <button className="tbtn" id="burger" onClick={aturMini} aria-label="Tampilkan / sembunyikan menu"><Ikon n="menu" /></button>
          <div className="tb-logo"><img src="/logo-posi.png" alt="" /></div>
          <div style={{ minWidth: 0 }} id="judulWrap"><h1>{aktif?.t ?? 'FINS'}</h1></div>
          <div className="sp" />
          <button className="tbtn" onClick={gantiMode} title="Mode terang / gelap"><Ikon n={gelap ? 'moon' : 'sun'} /></button>
        </header>
        <main id="content"><div key={path} className="page dari-kanan">{children}</div></main>
      </div>
      <nav id="bottomNav">
        {bawah.map((n) => (
          <Link key={n.k} href={n.href} className={(n.k === 'beranda' ? 'tengah' : '') + (aktif?.k === n.k ? ' on' : '')}>
            {n.k === 'beranda' ? <span className="bulat"><Ikon n={n.ic} /></span> : <Ikon n={n.ic} />}{n.t.split(' ')[0]}
            {cnt(n.cnt) > 0 && <span className="cnt">{cnt(n.cnt)}</span>}
          </Link>))}
        <button onClick={() => setLaci(true)}><Ikon n="menu" />Menu</button>
      </nav>
    </div>
  );
}
