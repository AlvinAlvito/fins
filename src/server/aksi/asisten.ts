/* AI Asisten FINS (konsep sama dengan HRIS): menjawab pertanyaan berbasis data keuangan lewat Claude (AI utama) dengan pemanggilan alat;
   Groq menjadi cadangan bila Claude gagal. Data dibaca lewat alat di lib/ai/alat.ts (baca-saja); kolom rahasia tidak pernah dikirim ke model.
   Semua pengguna FINS boleh bertanya; Super Admin dapat memantau percakapan semua pengguna. */
import type Anthropic from '@anthropic-ai/sdk';
import { Gagal, gagal } from '@/lib/http';
import { adaClaude, claude, FALLBACK, modelClaude } from '@/lib/ai/claude';
import { logAksi, need } from '@/lib/aturan';
import { exec, q, q1, sisipkan } from '@/lib/db';
import { i, s } from '@/lib/http';
import { DEFINISI_ALAT, jalankanAlat, konteksAturan } from '@/lib/ai/alat';
import { tglWIB, jamWIB } from '@/lib/waktu';
import type { KumpulanAksi } from '../daftar';

const MODEL = () => process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const MAKS_PUTARAN = 6;
type Pesan = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null; tool_calls?: unknown[]; tool_call_id?: string; name?: string };

const MODEL_CADANGAN = 'openai/gpt-oss-20b';
const jeda = (ms: number) => new Promise((s) => setTimeout(s, ms));
/* batas kuota (429): tunggu sesuai retry-after bila singkat, lalu coba lagi; masih penuh -> model cadangan */
async function groq(messages: Pesan[]): Promise<{ content: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] }> {
  const kunci = process.env.GROQ_API_KEY;
  if (!kunci) gagal('AI Asisten belum dikonfigurasi (GROQ_API_KEY belum diisi di .env.local)');
  const urutan = [MODEL(), MODEL(), MODEL_CADANGAN].filter((m, i, l) => i < 2 || m !== l[0]);
  let tunggu = 0;
  for (const model of urutan) {
    if (tunggu) await jeda(tunggu);
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST', signal: AbortSignal.timeout(60000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${kunci}` },
      body: JSON.stringify({ model, messages, tools: DEFINISI_ALAT, tool_choice: 'auto', temperature: 0.2, max_completion_tokens: 1800 }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j.choices?.[0]?.message ?? { content: null };
    // model sesekali menulis panggilan alat yang rusak (400 tool_use_failed): cukup coba lagi
    if (r.status === 400 && /tool_use_failed|failed to call a function|parse/i.test(JSON.stringify(j))) { tunggu = 0; continue; }
    if (r.status !== 429) {
      console.error('[asisten] groq', r.status, JSON.stringify(j).slice(0, 400));
      gagal('Layanan AI sedang tidak tersedia (' + r.status + ')');
    }
    const detik = Number(r.headers.get('retry-after')) || 5;
    tunggu = detik <= 20 ? detik * 1000 + 300 : 0;
  }
  gagal('Kuota AI per menit sedang penuh. Tunggu sekitar satu menit, lalu kirim ulang pertanyaan.');
}

/* istilah teknis database yang masih lolos diganti istilah aplikasi */
const ISTILAH: [RegExp, string][] = [
  [/`?\bpengajuan_dana\b`?/g, 'Pengajuan Dana'], [/`?\bklaim\b`?/g, 'Refund/Cashback'], [/`?\btransaksi_kas\b`?/g, 'transaksi kas'],
  [/`?\bmutasi_bank\b`?/g, 'mutasi bank'], [/`?\bkategori_biaya\b`?/g, 'kategori biaya'], [/`null`/g, 'kosong'],
];
/* jaring pengaman bila model tetap menulis detail teknis: buang blok kode, label "Query yang dijalankan", dan "Hasil: N baris" */
function bersihkan(teks: string): string {
  for (const [pola, ganti] of ISTILAH) teks = teks.replace(pola, ganti);
  return teks
    .replace(/^[ \t]*(>[ \t]*)?```[\s\S]*?^[ \t]*(>[ \t]*)?```[ \t]*$/gm, '')
    .replace(/^[ \t]*(>[ \t]*)?[*_]*(query|kueri|sql)\b[^\n]*:[*_]*[ \t]*$/gim, '')
    .replace(/^[ \t]*(>[ \t]*)?[*_]*hasil[*_]*\s*:\s*\d+\s*baris\.?[*_]*[ \t]*$/gim, '')
    .replace(/^[ \t]*>[ \t]*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function promptSistem(nama: string): Promise<string> {
  return `Anda adalah "Asisten FINS POSI", analis keuangan untuk Yayasan Pendidikan POSI. Anda membantu ${nama} (tim Finance / Direktur) menjawab pertanyaan berdasarkan DATA ASLI di database FINS:
Pengajuan Dana (nomor PD/...), Refund (RF/...), Cashback (CB/...), Kas & Bank, Mutasi Bank, dan Tagihan Masuk.
Hari ini ${tglWIB()} pukul ${jamWIB().slice(0, 5)} WIB. ${await konteksAturan()}

ATURAN WAJIB:
1. Setiap angka/fakta HARUS berasal dari hasil alat. Jangan menebak atau mengarang. Jika data tidak ada, katakan terus terang.
2. Pertanyaan umum (kondisi keuangan, saldo, apa yang perlu diproses hari ini) → ringkasan_keuangan. Daftar/saringan pengajuan → cari_pengajuan. Satu nomor → detail_pengajuan.
   Perbandingan / peringkat / total per divisi, kategori, kompetisi, sekolah, bulan → rekap_pengajuan. Arus kas → transaksi_kas. Rekening koran → mutasi_bank. Pembayaran pendaftaran → tagihan_masuk.
   Gunakan query_sql hanya bila alat lain tidak cukup; panggil lihat_skema dulu.
3. Sebutkan periode data yang dipakai (mis. "1–30 November 2026"). Bila pengguna tidak menyebut periode, pakai bulan berjalan (rekap: tahun berjalan).
4. Istilah: "dicairkan / ditransfer" = sudah dibayar (punya tanggal & nominal pencairan); "menunggu" = belum selesai, belum ditolak, belum dibatalkan; Refund = pengembalian uang ke pemohon (orang tua/peserta);
   Cashback = potongan untuk sekolah/guru pendamping (jumlah peserta × potongan per peserta). Nominal dalam Rupiah — tulis dengan format Rp1.250.000.
5. Jawab dalam Bahasa Indonesia, ringkas dan terstruktur: poin-poin atau tabel Markdown, sertakan kesimpulan singkat dan hal yang perlu ditindaklanjuti bila ada.
6. Tolak permintaan mengubah/menghapus/menyetujui data — Anda hanya bisa membaca. Arahkan ke menu: Pengajuan Dana / Refund / Cashback (verifikasi, transfer), Kas & Bank, Mutasi Bank, Tagihan Masuk, Pengaturan.
7. Pengguna non-teknis: JANGAN menampilkan query SQL, blok kode, nama tabel/kolom database, nama alat, atau jumlah baris hasil kueri.
8. Nomor rekening penerima & nomor HP pihak luar bersifat rahasia dan tidak tersedia untuk Anda.`;
}

type Jejak = { alat: string; ket: string; ok: boolean }[];
/* pemakaian token (untuk memantau biaya) */
type Pakai = { masuk: number; keluar: number; model: string };
const BATAS_LANGKAH = 'Pertanyaan ini membutuhkan terlalu banyak langkah. Coba persempit, mis. sebutkan nama karyawan atau periode tertentu.';

/* jalankan satu alat dan catat jejaknya; hasil dipotong agar konteks tidak membengkak */
async function pakaiAlat(nama: string, arg: Record<string, unknown>, jejak: Jejak): Promise<{ isi: string; ok: boolean }> {
  let isi: string, ok = true;
  try {
    isi = JSON.stringify(await jalankanAlat(nama, arg));
    if (isi.length > 12000) isi = isi.slice(0, 12000) + '…(dipotong)';
  } catch (e) {
    ok = false;
    isi = JSON.stringify({ galat: e instanceof Error ? e.message : String(e) });
  }
  const ket = nama === 'query_sql' ? String(arg.tujuan ?? '').slice(0, 160) : Object.entries(arg).map(([k, v]) => `${k}: ${v}`).join(', ').slice(0, 160);
  jejak.push({ alat: nama, ket, ok });
  return { isi, ok };
}

/* Claude: definisi alat yang sama, dalam format Anthropic */
const ALAT_CLAUDE = DEFINISI_ALAT.map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters })) as Anthropic.Beta.BetaTool[];
async function jawabClaude(sistem: string, riwayat: { role: 'user' | 'assistant'; content: string }[], jejak: Jejak, pakai: Pakai): Promise<string> {
  const pesan: Anthropic.Beta.BetaMessageParam[] = riwayat.map((x) => ({ role: x.role, content: x.content }));
  for (let putaran = 0; putaran < MAKS_PUTARAN; putaran++) {
    const r = await claude().beta.messages.stream({
      ...FALLBACK(), model: modelClaude('asisten'), max_tokens: 16000, system: sistem, tools: ALAT_CLAUDE, messages: pesan,
      output_config: { effort: 'medium' }, cache_control: { type: 'ephemeral' },
    }).finalMessage();
    pakai.model = r.model;
    pakai.masuk += (r.usage.input_tokens ?? 0) + (r.usage.cache_read_input_tokens ?? 0) + (r.usage.cache_creation_input_tokens ?? 0);
    pakai.keluar += r.usage.output_tokens ?? 0;
    if (r.stop_reason === 'refusal') return 'Maaf, pertanyaan ini tidak dapat saya jawab.';
    pesan.push({ role: 'assistant', content: r.content });
    const panggil = r.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
    if (!panggil.length || r.stop_reason !== 'tool_use') {
      return bersihkan(r.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n')) || 'Maaf, saya belum bisa menjawab pertanyaan itu.';
    }
    const hasil: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const p of panggil) {
      const { isi, ok } = await pakaiAlat(p.name, (p.input && typeof p.input === 'object' ? p.input : {}) as Record<string, unknown>, jejak);
      hasil.push({ type: 'tool_result', tool_use_id: p.id, content: isi, ...(ok ? {} : { is_error: true }) });
    }
    pesan.push({ role: 'user', content: hasil });
  }
  return BATAS_LANGKAH;
}

/* Groq (cadangan): format pesan gaya OpenAI */
async function jawabGroq(sistem: string, riwayat: { role: 'user' | 'assistant'; content: string }[], jejak: Jejak): Promise<string> {
  const pesan: Pesan[] = [{ role: 'system', content: sistem }, ...riwayat];
  for (let putaran = 0; putaran < MAKS_PUTARAN; putaran++) {
    const jawab = await groq(pesan);
    const panggil = jawab.tool_calls ?? [];
    if (!panggil.length) return bersihkan(jawab.content ?? '') || 'Maaf, saya belum bisa menjawab pertanyaan itu.';
    pesan.push({ role: 'assistant', content: jawab.content ?? null, tool_calls: panggil });
    for (const p of panggil) {
      let arg: Record<string, unknown> = {};
      try { arg = JSON.parse(p.function.arguments || '{}'); } catch { /* argumen rusak */ }
      const { isi } = await pakaiAlat(p.function.name, arg, jejak);
      pesan.push({ role: 'tool', tool_call_id: p.id, name: p.function.name, content: isi });
    }
  }
  return BATAS_LANGKAH;
}

const json = <T>(t: unknown, bawaan: T): T => { try { return t ? JSON.parse(String(t)) : bawaan; } catch { return bawaan; } };
/* percakapan milik pengguna; Super Admin boleh membuka percakapan siapa pun (memantau) */
async function percakapanBoleh(id: number, u: Record<string, any>, ubah = false) {
  const p = await q1('SELECT p.*, u.nama FROM ai_percakapan p JOIN users u ON u.id=p.user_id WHERE p.id=?', [id]);
  if (!p) gagal('Percakapan tidak ditemukan', 404);
  if (p.user_id !== u.id && (ubah || u.peran !== 'superadmin')) gagal('Anda tidak berwenang', 403);
  return p;
}
const judulDari = (t: string) => { const x = t.replace(/\s+/g, ' ').trim(); return x.length > 60 ? x.slice(0, 57).replace(/\s+\S*$/, '') + '…' : x; };

export const aksiAsisten: KumpulanAksi = {
  /* daftar percakapan: milik sendiri; Super Admin bisa melihat semua pengguna (semua=1) */
  async ai_percakapan_daftar(m) {
    const u = await need();
    const semua = m.semua && u.peran === 'superadmin';
    const w: string[] = [], p: unknown[] = [];
    if (!semua) { w.push('p.user_id=?'); p.push(u.id); }
    const cari = s(m, 'cari');
    if (cari) { w.push('(p.judul LIKE ? OR EXISTS (SELECT 1 FROM ai_pesan x WHERE x.percakapan_id=p.id AND x.isi LIKE ?))'); const k = '%' + cari.replace(/[\\%_]/g, '\\$&') + '%'; p.push(k, k); }
    const l = await q(`SELECT p.id, p.judul, p.jumlah_pesan, p.created_at, p.updated_at, p.user_id, u.nama,
      (SELECT COALESCE(SUM(token_masuk),0) FROM ai_pesan WHERE percakapan_id=p.id) tin, (SELECT COALESCE(SUM(token_keluar),0) FROM ai_pesan WHERE percakapan_id=p.id) tout
      FROM ai_percakapan p JOIN users u ON u.id=p.user_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY p.updated_at DESC LIMIT 300`, p);
    return { bisaSemua: u.peran === 'superadmin', item: l.map((x) => ({ id: x.id, judul: x.judul, jumlah: x.jumlah_pesan, dibuat: x.created_at, diubah: x.updated_at,
      milikSaya: x.user_id === u.id, nama: x.nama, tokenMasuk: Number(x.tin), tokenKeluar: Number(x.tout) })) };
  },

  async ai_percakapan_buka(m) {
    const u = await need();
    const p = await percakapanBoleh(i(m, 'id'), u);
    const l = await q('SELECT * FROM ai_pesan WHERE percakapan_id=? ORDER BY id', [p.id]);
    return { id: p.id, judul: p.judul, milikSaya: p.user_id === u.id, nama: p.nama,
      pesan: l.map((x) => ({ id: x.id, role: x.role, content: x.isi, jejak: json<Jejak>(x.jejak, []), galat: !!x.galat, ai: x.ai, model: x.model,
        tokenMasuk: x.token_masuk, tokenKeluar: x.token_keluar, durasiMs: x.durasi_ms, waktu: x.created_at })) };
  },

  async ai_percakapan_ubah(m) {
    const u = await need();
    const p = await percakapanBoleh(i(m, 'id'), u, true);
    const judul = s(m, 'judul').replace(/\s+/g, ' ').slice(0, 150);
    if (!judul) gagal('Judul tidak boleh kosong');
    await exec('UPDATE ai_percakapan SET judul=?, updated_at=updated_at WHERE id=?', [judul, p.id]);
    return { pesan: 'Judul diganti' };
  },

  async ai_percakapan_hapus(m) {
    const u = await need();
    const p = await percakapanBoleh(i(m, 'id'), u, true);
    await exec('DELETE FROM ai_percakapan WHERE id=?', [p.id]);
    return { pesan: 'Percakapan dihapus' };
  },

  /* tanya: riwayat diambil dari database (8 pesan terakhir yang bukan galat), lalu pertanyaan & jawaban disimpan */
  async ai_tanya(m) {
    const u = await need();
    const pertanyaan = s(m, 'pertanyaan').slice(0, 4000);
    if (!pertanyaan) gagal('Tuliskan pertanyaan Anda');
    let id = i(m, 'percakapanId');
    if (id) await percakapanBoleh(id, u, true);
    else id = await sisipkan('ai_percakapan', { user_id: u.id, judul: judulDari(pertanyaan) });
    const lalu = (await q("SELECT role, isi FROM ai_pesan WHERE percakapan_id=? AND galat=0 ORDER BY id DESC LIMIT 8", [id])).reverse();
    // riwayat harus diawali pertanyaan pengguna
    while (lalu.length && lalu[0].role !== 'user') lalu.shift();
    const riwayat = [...lalu.map((x) => ({ role: x.role as 'user' | 'assistant', content: String(x.isi).slice(0, 4000) })), { role: 'user' as const, content: pertanyaan }];
    await sisipkan('ai_pesan', { percakapan_id: id, role: 'user', isi: pertanyaan });
    await exec('UPDATE ai_percakapan SET jumlah_pesan=jumlah_pesan+1 WHERE id=?', [id]);
    await logAksi(u, 'ai_tanya', 'ai_percakapan', id, pertanyaan.slice(0, 250));

    const sistem = await promptSistem(u.nama), mulai = Date.now();
    const simpan = async (jawaban: string, jejak: Jejak, ai: string, pakai: Pakai | null, galat = false) => {
      await sisipkan('ai_pesan', { percakapan_id: id, role: 'assistant', isi: jawaban, jejak: JSON.stringify(jejak), galat: galat ? 1 : 0, ai, model: (pakai?.model ?? '').slice(0, 60),
        token_masuk: pakai?.masuk ?? null, token_keluar: pakai?.keluar ?? null, durasi_ms: Date.now() - mulai });
      await exec('UPDATE ai_percakapan SET jumlah_pesan=jumlah_pesan+1, updated_at=NOW() WHERE id=?', [id]);
      const p = await q1('SELECT judul FROM ai_percakapan WHERE id=?', [id]);
      return { percakapanId: id, judul: p?.judul ?? '', jawaban, jejak, ai };
    };
    try {
      if (adaClaude()) {
        const jejak: Jejak = [], pakai: Pakai = { masuk: 0, keluar: 0, model: '' };
        try { const jawaban = await jawabClaude(sistem, riwayat, jejak, pakai); return await simpan(jawaban, jejak, 'claude', pakai); }
        catch (e) { if (e instanceof Gagal) throw e; console.error('[asisten] Claude gagal, beralih ke Groq:', e instanceof Error ? e.message.slice(0, 300) : e); }
      }
      const jejak: Jejak = [];
      const jawaban = await jawabGroq(sistem, riwayat, jejak);
      return await simpan(jawaban, jejak, 'groq', { masuk: 0, keluar: 0, model: process.env.GROQ_MODEL || 'gpt-oss-120b' });
    } catch (e) {
      // galat tetap dicatat di percakapan agar terlihat saat dipantau; tidak ikut dikirim ke AI pada pertanyaan berikutnya
      const pesan = e instanceof Error ? e.message : 'Terjadi kesalahan';
      await simpan(pesan, [], '', null, true).catch(() => {});
      throw e;
    }
  },
};
