import { NextResponse } from 'next/server';
import { Gagal } from '@/lib/http';
import { jalankanDalamKonteks } from '@/lib/konteks';
import { verifikasi } from '@/lib/integrasi';
import { batalDariHris, terimaLpj, terimaPengajuan } from '@/server/aksi/pengajuan';
import { batalKlaimDariHris, terimaKlaim } from '@/server/aksi/klaim';
import { daftarKompetisi, tambahKompetisiDariHris } from '@/server/aksi/kompetisi';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/* Pintu masuk pesan dari HRIS (antar-server, bertanda tangan HMAC). Bukan untuk browser. */
const PENANGAN: Record<string, (d: Record<string, any>) => Promise<unknown>> = {
  'pengajuan.kirim': terimaPengajuan,
  'pengajuan.lpj': terimaLpj,
  'pengajuan.batal': batalDariHris,
  'klaim.kirim': terimaKlaim,
  'klaim.batal': batalKlaimDariHris,
  // pilihan kompetisi untuk form Refund & Cashback di HRIS (tanpa kolom internal)
  'kompetisi.daftar': async () => (await daftarKompetisi()).map(({ nama, jenis, tanggal }) => ({ nama, jenis, tanggal })),
  'kompetisi.tambah': tambahKompetisiDariHris,
  'ping': async () => ({ pong: true }),
};

export async function POST(req: Request) {
  const isi = await req.text();
  try {
    const pesan = verifikasi(req.headers.get('x-integrasi-waktu'), req.headers.get('x-integrasi-tanda'), isi);
    const fn = PENANGAN[String(pesan.jenis)];
    if (!fn) return NextResponse.json({ ok: false, error: 'Jenis pesan tidak dikenal' }, { status: 400 });
    const data = await jalankanDalamKonteks({ ip: 'hris', ua: 'integrasi', aksi: 'integrasi:' + pesan.jenis }, () => fn(pesan.data ?? {}));
    return NextResponse.json({ ok: true, data });
  } catch (e) {
    if (e instanceof Gagal) return NextResponse.json({ ok: false, error: e.message }, { status: e.kode });
    console.error('FINS [integrasi]', e);
    return NextResponse.json({ ok: false, error: 'Terjadi kesalahan di server FINS' }, { status: 500 });
  }
}
