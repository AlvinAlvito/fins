/* Penyimpanan berkas FINS (lampiran pengajuan, nota LPJ, bukti transfer) di luar folder public.
   Berkas hanya bisa dibuka lewat API setelah login. */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gagal } from './http';
import { tglWIB } from './waktu';

export const MAKS_BERKAS = 5 * 1024 * 1024;
export function folderPenyimpanan(): string {
  return path.resolve(process.env.STORAGE_DIR || './storage', 'private');
}
export function jalurAman(relatif: string): string | null {
  const dasar = folderPenyimpanan(), p = path.resolve(dasar, relatif);
  return p.startsWith(dasar + path.sep) ? p : null;
}
/* jenis berkas dikenali dari isinya, bukan dari nama */
export function kenaliBerkas(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { ext: 'png', mime: 'image/png' };
  if (buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return { ext: 'pdf', mime: 'application/pdf' };
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    if (buf.includes(Buffer.from('xl/'))) return { ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
    if (buf.includes(Buffer.from('word/'))) return { ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  }
  return null;
}
export const sidikBerkas = (buf: Buffer) => createHash('sha1').update(buf).digest('hex');

/* simpan buffer -> path relatif (per bulan) */
export async function simpanBerkas(buf: Buffer, awalan: string): Promise<{ path: string; mime: string; ukuran: number; sidik: string }> {
  if (buf.length > MAKS_BERKAS) gagal('Ukuran berkas maksimal 5 MB');
  const j = kenaliBerkas(buf);
  if (!j) gagal('Berkas harus berupa foto (JPG/PNG/WEBP), PDF, Excel, atau Word');
  const bulan = tglWIB().slice(0, 7);
  const rel = `${bulan}/${awalan}_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}.${j.ext}`;
  await mkdir(path.join(folderPenyimpanan(), bulan), { recursive: true });
  await writeFile(path.join(folderPenyimpanan(), rel), buf);
  return { path: rel, mime: j.mime, ukuran: buf.length, sidik: sidikBerkas(buf) };
}
export async function bacaBerkas(rel: string): Promise<Buffer | null> {
  const p = jalurAman(rel);
  if (!p) return null;
  try { return await readFile(p); } catch { return null; }
}
/* data URL (dari browser) -> buffer */
export function dariDataUrl(dataUrl: string): Buffer {
  const m = /^data:[^;,]*;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) gagal('Format berkas tidak sah');
  return Buffer.from(m[1], 'base64');
}
export const namaBerkasAman = (n: string, cadangan: string) => (n.replace(/[^\p{L}\p{N} ._()-]/gu, '_').trim() || cadangan).slice(0, 200);
