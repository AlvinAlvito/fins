/* Daftar semua aksi API FINS: nama aksi => fungsi penangan */
import type { Masukan } from '@/lib/http';

export type Penangan = (m: Masukan, req: Request) => Promise<unknown>;
export type KumpulanAksi = Record<string, Penangan>;

import { aksiAkun } from './aksi/akun';
import { aksiBeranda } from './aksi/beranda';
import { aksiPengajuan } from './aksi/pengajuan';
import { aksiKas } from './aksi/kas';
import { aksiMutasi } from './aksi/mutasi';

export const AKSI: KumpulanAksi = { ...aksiAkun, ...aksiBeranda, ...aksiPengajuan, ...aksiKas, ...aksiMutasi };
