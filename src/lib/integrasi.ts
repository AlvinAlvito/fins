/* Integrasi FINS ↔ HRIS (antar-server).
   - Setiap pesan ditandatangani HMAC-SHA256 dengan kunci rahasia bersama (INTEGRASI_RAHASIA) + cap waktu (maks. 5 menit),
     sehingga tidak bisa dipalsukan atau diputar ulang.
   - Pesan keluar dicatat dulu di integrasi_outbox lalu dikirim; bila HRIS sedang tidak bisa dihubungi, dikirim ulang
     berkala (jeda makin panjang) sampai berhasil. Penerima memproses pesan secara idempoten (kunci unik / versi). */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { exec, q } from './db';
import { gagal } from './http';
import { diLuarKonteks } from './konteks';

const RAHASIA = () => process.env.INTEGRASI_RAHASIA || '';
export const HRIS_URL = () => (process.env.HRIS_URL || '').replace(/\/+$/, '');

export function tandaTangan(waktu: string, isi: string): string {
  return createHmac('sha256', RAHASIA()).update(waktu + '.' + isi).digest('hex');
}
/* verifikasi permintaan masuk; kembalikan isi JSON */
export function verifikasi(waktu: string | null, tanda: string | null, isi: string): Record<string, any> {
  if (RAHASIA().length < 32) gagal('Integrasi belum dikonfigurasi', 503);
  const t = Number(waktu);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) gagal('Cap waktu tidak sah', 401);
  const harap = Buffer.from(tandaTangan(String(waktu), isi), 'hex'), dapat = Buffer.from(String(tanda ?? ''), 'hex');
  if (harap.length !== dapat.length || !timingSafeEqual(harap, dapat)) gagal('Tanda tangan tidak sah', 401);
  try { return JSON.parse(isi); } catch { gagal('Isi pesan tidak sah'); }
}

/* kirim satu pesan ke HRIS (POST /api/integrasi) */
async function kirim(jenis: string, data: unknown): Promise<void> {
  if (!HRIS_URL()) throw new Error('HRIS_URL belum diisi');
  const isi = JSON.stringify({ jenis, data }), waktu = String(Math.floor(Date.now() / 1000));
  const r = await fetch(HRIS_URL() + '/api/integrasi', {
    method: 'POST', signal: AbortSignal.timeout(30000),
    headers: { 'Content-Type': 'application/json', 'X-Integrasi-Waktu': waktu, 'X-Integrasi-Tanda': tandaTangan(waktu, isi), 'X-Integrasi-Dari': 'fins' },
    body: isi,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw Object.assign(new Error(`${r.status} ${String(j.error ?? '').slice(0, 200)}`), { status: r.status });
}

/* masukkan ke kotak keluar (kunci sama = diganti dengan isi terbaru bila belum terkirim) lalu coba kirim segera */
export async function antrekan(jenis: string, kunci: string, data: unknown): Promise<void> {
  await exec(`INSERT INTO integrasi_outbox (jenis, kunci, payload, status, kirim_berikut) VALUES (?,?,?,'antri',NOW())
    ON DUPLICATE KEY UPDATE payload=VALUES(payload), status='antri', percobaan=0, galat='', kirim_berikut=NOW()`, [jenis, kunci.slice(0, 120), JSON.stringify(data)]);
  // dikirim di luar transaksi/permintaan; bila baris belum ter-commit, terkirim pada putaran berikutnya (30 detik)
  diLuarKonteks(() => { setTimeout(() => { void prosesOutbox().catch(() => {}); }, 300); });
}

let berjalan = false;
/* kirim pesan yang antri; jeda percobaan ulang: 1, 2, 4, 8 ... maks 60 menit */
export async function prosesOutbox(): Promise<number> {
  if (berjalan) return 0;
  berjalan = true;
  let n = 0;
  try {
    const l = await q("SELECT * FROM integrasi_outbox WHERE status='antri' AND (kirim_berikut IS NULL OR kirim_berikut <= NOW()) ORDER BY id LIMIT 20");
    for (const x of l) {
      try {
        await kirim(x.jenis, JSON.parse(x.payload));
        await exec("UPDATE integrasi_outbox SET status='terkirim', terkirim_at=NOW(), galat='', percobaan=percobaan+1, payload='{}' WHERE id=?", [x.id]);
        n++;
      } catch (e) {
        // ditolak karena isi (4xx selain 401/429) tidak akan berhasil bila diulang -> gagal permanen
        const st = Number((e as { status?: number }).status ?? 0), permanen = st >= 400 && st < 500 && st !== 401 && st !== 429;
        const jeda = Math.min(60, 2 ** Math.min(Number(x.percobaan), 6));
        await exec(`UPDATE integrasi_outbox SET percobaan=percobaan+1, galat=?, kirim_berikut=DATE_ADD(NOW(), INTERVAL ? MINUTE),
          status=IF(? OR percobaan+1 >= 200, 'gagal', 'antri') WHERE id=?`, [String(e instanceof Error ? e.message : e).slice(0, 500), jeda, permanen ? 1 : 0, x.id]);
      }
    }
  } finally { berjalan = false; }
  return n;
}
