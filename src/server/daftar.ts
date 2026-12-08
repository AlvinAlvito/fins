/* Daftar semua aksi API FINS: nama aksi => fungsi penangan */
import type { Masukan } from '@/lib/http';

export type Penangan = (m: Masukan, req: Request) => Promise<unknown>;
export type KumpulanAksi = Record<string, Penangan>;

import { aksiAkun } from './aksi/akun';
import { aksiBeranda } from './aksi/beranda';
import { aksiPengajuan } from './aksi/pengajuan';
import { aksiKas } from './aksi/kas';
import { aksiMutasi } from './aksi/mutasi';
import { aksiKlaim } from './aksi/klaim';
import { aksiAsisten } from './aksi/asisten';
import { aksiLaporan } from './aksi/laporan';
import { aksiBukti } from './aksi/bukti';
import { aksiKompetisi } from './aksi/kompetisi';

export const AKSI: KumpulanAksi = { ...aksiAkun, ...aksiBeranda, ...aksiPengajuan, ...aksiKas, ...aksiMutasi, ...aksiKlaim, ...aksiAsisten, ...aksiLaporan, ...aksiBukti, ...aksiKompetisi };
