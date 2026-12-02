'use client';
/* AI Asisten FINS (sama dengan HRIS): tanya-jawab berbasis data keuangan, dengan riwayat percakapan seperti aplikasi chat AI:
   daftar percakapan di samping, percakapan baru, lanjutkan / ganti judul / hapus percakapan.
   Super Admin dapat memantau percakapan semua pengguna (hanya lihat), lengkap dengan model, token, dan perkiraan biaya. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAplikasi } from '@/components/Aplikasi';
import { Ikon } from '@/components/Ikon';
import { Markdown } from '@/components/Markdown';
import { api } from '@/lib/klien/api';
import { NAMA_BULAN } from '@/lib/klien/format';

type Jejak = { alat: string; ket: string; ok: boolean };
type Pesan = { id?: number; role: 'user' | 'assistant'; content: string; jejak?: Jejak[]; galat?: boolean; ai?: string; model?: string;
  tokenMasuk?: number | null; tokenKeluar?: number | null; durasiMs?: number | null; waktu?: string };
type Ringkas = { id: number; judul: string; jumlah: number; dibuat: string; diubah: string; milikSaya: boolean; nama: string; tokenMasuk: number; tokenKeluar: number };
const NAMA_ALAT: Record<string, string> = { ringkasan_keuangan: 'Ringkasan keuangan', cari_pengajuan: 'Mencari pengajuan', detail_pengajuan: 'Detail pengajuan',
  rekap_pengajuan: 'Rekap pengajuan', transaksi_kas: 'Transaksi kas & bank', mutasi_bank: 'Mutasi bank', tagihan_masuk: 'Tagihan masuk', lihat_skema: 'Daftar data', query_sql: 'Kueri data' };
/* perkiraan biaya (USD per 1 juta token masuk / keluar); token cache sebenarnya lebih murah, jadi ini batas atas */
const HARGA: [RegExp, number, number][] = [[/opus/, 4, 20], [/sonnet/, 2, 10], [/haiku/, 0.1, 0.5]];
const biaya = (model: string | undefined, masuk: number, keluar: number) => {
  const h = HARGA.find(([r]) => r.test(model ?? ''));
  return h ? (masuk * h[1] + keluar * h[2]) / 1e6 : null;
};
const usd = (n: number | null) => (n == null ? '' : n < 0.01 ? '< $0,01' : '$' + n.toFixed(3).replace('.', ','));
const namaModel = (m?: string) => (m ? m.replace(/^claude-/, '').replace(/-(\d)-(\d)$/, ' $1.$2').replace(/^./, (c) => c.toUpperCase()) : '');
const waktuRelatif = (t: string) => {
  const d = new Date(t.replace(' ', 'T')), s = (Date.now() - d.getTime()) / 1000;
  if (s < 60) return 'baru saja'; if (s < 3600) return Math.floor(s / 60) + ' mnt lalu'; if (s < 86400) return Math.floor(s / 3600) + ' jam lalu';
  if (s < 7 * 86400) return Math.floor(s / 86400) + ' hari lalu';
  return `${d.getDate()} ${NAMA_BULAN[d.getMonth()].slice(0, 3)}${d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''}`;
};

export default function Asisten() {
  const { me, galat, toast, yakin, tanya } = useAplikasi();
  const [daftar, setDaftar] = useState<Ringkas[] | null>(null), [bisaSemua, setBisaSemua] = useState(false);
  const [semua, setSemua] = useState(false), [cari, setCari] = useState('');
  const [aktif, setAktif] = useState<{ id: number; judul: string; milikSaya: boolean; nama: string } | null>(null);
  const [pesan, setPesan] = useState<Pesan[]>([]), [memuat, setMemuat] = useState(false);
  const [teks, setTeks] = useState(''), [proses, setProses] = useState(false), [tahap, setTahap] = useState(0);
  const [panel, setPanel] = useState(false);   // daftar percakapan di HP
  const bawah = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null), tunda = useRef<ReturnType<typeof setTimeout>>(undefined);
  const bulan = NAMA_BULAN[new Date().getMonth()];
  const contoh = [
    'Bagaimana kondisi keuangan hari ini dan apa saja yang perlu diproses?',
    `Berapa total pengajuan dana per divisi bulan ${bulan}?`,
    `Berapa total cashback per kompetisi tahun ini?`,
    'Refund apa saja yang masih menunggu transfer?',
    `Berapa uang masuk dan keluar bulan ${bulan}, per kategori?`,
    'Mutasi bank mana yang belum dicocokkan?',
    'Ringkas pengajuan [nomor pengajuan]',
  ];

  const muatDaftar = useCallback(() => api<{ item: Ringkas[]; bisaSemua: boolean }>('ai_percakapan_daftar', { semua: semua ? 1 : 0, cari }, true)
    .then((r) => { setDaftar(r.item); setBisaSemua(r.bisaSemua); }).catch(galat), [semua, cari, galat]);
  useEffect(() => { clearTimeout(tunda.current); tunda.current = setTimeout(muatDaftar, cari ? 300 : 0); return () => clearTimeout(tunda.current); }, [muatDaftar, cari]);

  const buka = useCallback(async (id: number) => {
    setMemuat(true); setPanel(false);
    try {
      const r = await api<{ id: number; judul: string; milikSaya: boolean; nama: string; pesan: Pesan[] }>('ai_percakapan_buka', { id }, true);
      setAktif({ id: r.id, judul: r.judul, milikSaya: r.milikSaya, nama: r.nama }); setPesan(r.pesan);
      history.replaceState(null, '', '/asisten?c=' + id);
    } catch (e) { galat(e); } finally { setMemuat(false); }
  }, [galat]);
  // tautan langsung ke percakapan: /asisten?c=12
  useEffect(() => { const c = Number(new URLSearchParams(window.location.search).get('c')); if (c) void buka(c); }, [buka]);
  useEffect(() => { bawah.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [pesan, proses]);
  useEffect(() => { if (!proses) return; setTahap(0); const t = setInterval(() => setTahap((x) => x + 1), 2200); return () => clearInterval(t); }, [proses]);

  const baru = () => { setAktif(null); setPesan([]); setPanel(false); history.replaceState(null, '', '/asisten'); setTimeout(() => input.current?.focus(), 50); };
  const kirim = async (isi?: string) => {
    const q = (isi ?? teks).trim();
    if (!q || proses) return;
    setPesan((x) => [...x, { role: 'user', content: q }]); setTeks(''); setProses(true);
    try {
      const r = await api<{ percakapanId: number; judul: string; jawaban: string; jejak: Jejak[] }>('ai_tanya', { percakapanId: aktif?.id ?? 0, pertanyaan: q }, true);
      if (!aktif) history.replaceState(null, '', '/asisten?c=' + r.percakapanId);
      // muat ulang agar model, token, dan waktu ikut tampil
      const d = await api<{ id: number; judul: string; milikSaya: boolean; nama: string; pesan: Pesan[] }>('ai_percakapan_buka', { id: r.percakapanId }, true);
      setAktif({ id: d.id, judul: d.judul, milikSaya: d.milikSaya, nama: d.nama }); setPesan(d.pesan);
    } catch (e) {
      setPesan((x) => [...x, { role: 'assistant', content: e instanceof Error ? e.message : 'Terjadi kesalahan', galat: true }]);
    } finally { setProses(false); muatDaftar(); setTimeout(() => input.current?.focus(), 50); }
  };
  const gantiJudul = async (p: { id: number; judul: string }) => {
    const j = await tanya('Judul percakapan', p.judul, { judul: 'Ganti judul' });
    if (!j?.trim()) return;
    api<{ pesan: string }>('ai_percakapan_ubah', { id: p.id, judul: j }).then(() => { muatDaftar(); if (aktif?.id === p.id) setAktif({ ...aktif, judul: j.trim() }); }).catch(galat);
  };
  const hapus = async (p: { id: number; judul: string }) => {
    if (!(await yakin('Hapus percakapan ini?', p.judul, { ya: 'Hapus' }))) return;
    api<{ pesan: string }>('ai_percakapan_hapus', { id: p.id }).then((r) => { toast(r.pesan); if (aktif?.id === p.id) baru(); muatDaftar(); }).catch(galat);
  };

  const LANGKAH = ['Memahami pertanyaan…', 'Mengambil data dari database…', 'Menghitung saldo & total…', 'Menyusun jawaban…'];
  const hanyaLihat = !!aktif && !aktif.milikSaya;
  const totalMasuk = pesan.reduce((a, p) => a + (p.tokenMasuk ?? 0), 0), totalKeluar = pesan.reduce((a, p) => a + (p.tokenKeluar ?? 0), 0);
  const modelAkhir = [...pesan].reverse().find((p) => p.model)?.model;

  const Daftar = (
    <aside className={'ai-riwayat' + (panel ? ' buka' : '')}>
      <button className="btn ai-baru" onClick={baru}><Ikon n="plus" />Percakapan baru</button>
      <div className="ai-cari"><Ikon n="search" /><input value={cari} onChange={(e) => setCari(e.target.value)} placeholder="Cari percakapan…" aria-label="Cari percakapan" /></div>
      {bisaSemua && <div className="seg ai-lingkup">{([[false, 'Milik saya'], [true, 'Semua pengguna']] as const).map(([v, t]) =>
        <button key={t} type="button" className={semua === v ? 'on' : ''} onClick={() => setSemua(v)}>{t}</button>)}</div>}
      <div className="ai-daftar">
        {!daftar ? <div className="skel" style={{ height: 120 }} />
          : !daftar.length ? <div className="tiny muted" style={{ padding: '14px 8px' }}>{cari ? 'Tidak ada percakapan yang cocok.' : 'Belum ada percakapan.'}</div>
          : daftar.map((p) => (
            <div key={p.id} className={'ai-item' + (aktif?.id === p.id ? ' on' : '')} role="button" tabIndex={0} onClick={() => buka(p.id)} onKeyDown={(e) => { if (e.key === 'Enter') buka(p.id); }}>
              <div className="ai-item-teks"><b>{p.judul || 'Tanpa judul'}</b>
                <span className="tiny muted">{semua && !p.milikSaya ? p.nama + ' · ' : ''}{waktuRelatif(p.diubah)} · {Math.ceil(p.jumlah / 2)} tanya</span></div>
              {p.milikSaya && <span className="ai-item-aksi">
                <button type="button" onClick={(e) => { e.stopPropagation(); void gantiJudul(p); }} aria-label="Ganti judul"><Ikon n="pencil" /></button>
                <button type="button" onClick={(e) => { e.stopPropagation(); void hapus(p); }} aria-label="Hapus percakapan"><Ikon n="trash-2" /></button></span>}
            </div>))}
      </div>
    </aside>
  );

  return (
    <div className="ai-tata">
      {Daftar}
      {panel && <div className="ai-tirai" onClick={() => setPanel(false)} />}
      <div className="ai-wadah">
        <div className="card ai-kepala">
          <button className="btn ghost sm auto ai-tombol-riwayat" onClick={() => setPanel(true)} aria-label="Riwayat percakapan"><Ikon n="history" /></button>
          <span className="ai-logo"><Ikon n="sparkles" /></span>
          <div style={{ flex: 1, minWidth: 0 }}><h3 style={{ margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{aktif?.judul || 'AI Asisten FINS'}</h3>
            <div className="tiny muted">{aktif ? <>{hanyaLihat ? `Percakapan ${aktif.nama} · ` : ''}{modelAkhir && namaModel(modelAkhir) + ' · '}{(totalMasuk + totalKeluar).toLocaleString('id-ID')} token
              {biaya(modelAkhir, totalMasuk, totalKeluar) != null && ' · ≈ ' + usd(biaya(modelAkhir, totalMasuk, totalKeluar))}</>
              : 'Tanya apa saja tentang pengajuan dana, refund, cashback, kas & bank, mutasi, dan tagihan. Jawaban diambil dari data asli (baca-saja).'}</div></div>
          {aktif && <button className="btn ghost sm auto" disabled={proses} onClick={baru}><Ikon n="plus" />Baru</button>}
        </div>

        <div className="ai-obrolan">
          {memuat && <div className="skel" style={{ height: 160 }} />}
          {!memuat && !pesan.length && (
            <div className="ai-sambut">
              <div className="ai-sambut-ic"><Ikon n="sparkles" /></div>
              <h3>Halo {me?.nama?.split(' ')[0]}, ada yang bisa saya bantu?</h3>
              <div className="ai-contoh">{contoh.map((c) => <button key={c} type="button" onClick={() => (c.includes('[') ? (setTeks(c), setTimeout(() => {
                const el = input.current; if (!el) return; el.focus(); const a = c.indexOf('['); el.setSelectionRange(a, c.indexOf(']') + 1);
              }, 30)) : kirim(c))}><Ikon n="send" />{c}</button>)}</div>
            </div>)}
          {!memuat && pesan.map((p, i) => (
            <div key={p.id ?? 'x' + i} className={'ai-pesan ' + (p.role === 'user' ? 'saya' : 'ai') + (p.galat ? ' galat' : '')}>
              {p.role === 'assistant' && <span className="ai-av"><Ikon n={p.galat ? 'circle-alert' : 'sparkles'} /></span>}
              <div className="ai-gelembung">
                {p.role === 'user' ? p.content : <Markdown teks={p.content} />}
                {!!p.jejak?.length && <details className="ai-jejak"><summary><Ikon n="layers" />Data yang dipakai ({p.jejak.length})</summary>
                  <ul>{p.jejak.map((j, n) => <li key={n} className={j.ok ? '' : 'gagal'}><b>{NAMA_ALAT[j.alat] ?? j.alat}</b>{j.ket && <span> · {j.ket}</span>}{!j.ok && <span> · gagal</span>}</li>)}</ul></details>}
                {p.role === 'assistant' && !p.galat && (p.model || p.ai) && <div className="ai-meta">
                  {namaModel(p.model) || p.ai}{p.ai === 'groq' && ' (cadangan)'}{p.tokenMasuk != null && p.ai === 'claude' && <> · {((p.tokenMasuk ?? 0) + (p.tokenKeluar ?? 0)).toLocaleString('id-ID')} token · ≈ {usd(biaya(p.model, p.tokenMasuk ?? 0, p.tokenKeluar ?? 0))}</>}
                  {p.durasiMs != null && <> · {(p.durasiMs / 1000).toFixed(1).replace('.', ',')} dtk</>}</div>}
              </div>
            </div>))}
          {proses && <div className="ai-pesan ai"><span className="ai-av"><Ikon n="sparkles" /></span>
            <div className="ai-gelembung ai-pikir"><span className="ai-titik"><i /><i /><i /></span>{LANGKAH[Math.min(tahap, LANGKAH.length - 1)]}</div></div>}
          <div ref={bawah} />
        </div>

        {hanyaLihat ? <div className="note ai-hanya-lihat"><Ikon n="eye" /> Anda sedang memantau percakapan milik <b>{aktif?.nama}</b> (hanya lihat).
          <button className="btn ghost sm auto" onClick={baru}><Ikon n="plus" />Percakapan baru</button></div> : (
          <div className="ai-input">
            <textarea ref={input} rows={1} value={teks} placeholder="Tulis pertanyaan… (Enter untuk kirim, Shift+Enter baris baru)" disabled={proses}
              onChange={(e) => setTeks(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void kirim(); } }} />
            <button className="btn auto" disabled={proses || !teks.trim()} onClick={() => kirim()} aria-label="Kirim pertanyaan"><Ikon n="send" /></button>
          </div>)}
        <div className="tiny muted ai-catatan">Percakapan tersimpan otomatis. Pertanyaan & data terkait diproses oleh layanan AI Claude (Anthropic), dengan Groq sebagai cadangan. Data rahasia (password, nomor rekening & HP penerima) tidak pernah dikirim. AI dapat keliru — periksa kembali sebelum mengambil keputusan.</div>
      </div>
    </div>
  );
}
