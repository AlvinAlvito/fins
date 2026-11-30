import { exec, q } from './db';
import { simpanSementara } from './konteks';

export async function semuaPengaturan(): Promise<Record<string, string>> {
  return simpanSementara('settings', async () => Object.fromEntries((await q('SELECT k, v FROM settings')).map((r) => [r.k, r.v ?? ''])));
}
export async function setg(k: string, bawaan = ''): Promise<string> {
  const s = await semuaPengaturan();
  return k in s ? s[k] : bawaan;
}
export async function setgAngka(k: string, bawaan = 0): Promise<number> {
  const n = Number(await setg(k, String(bawaan)));
  return Number.isFinite(n) ? n : bawaan;
}
export async function simpanPengaturan(k: string, v: string): Promise<void> {
  await exec('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v=VALUES(v)', [k, v]);
}
