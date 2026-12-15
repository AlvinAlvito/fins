/* Hapus berkas lampiran dari disk bila sudah tidak dirujuk baris lampiran mana pun.
   Panggil SETELAH transaksi selesai, supaya berkas tidak hilang bila transaksi dibatalkan. */
import { unlink } from 'node:fs/promises';
import { q1 } from './db';
import { jalurAman } from './berkas';

export async function buangBerkas(paths: string[]) {
  for (const rel of new Set(paths)) {
    const r = await q1('SELECT (SELECT COUNT(*) FROM pengajuan_lampiran WHERE path=?) + (SELECT COUNT(*) FROM klaim_lampiran WHERE path=?) n', [rel, rel]);
    if (Number(r?.n ?? 0) > 0) continue;
    const abs = jalurAman(rel);
    if (abs) await unlink(abs).catch(() => {});
  }
}
