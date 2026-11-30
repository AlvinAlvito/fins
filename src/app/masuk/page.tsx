import { redirect } from 'next/navigation';
import { PenyediaAplikasi } from '@/components/Aplikasi';
import { dataAwal } from '@/lib/awal';
import { FormMasuk } from './FormMasuk';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Masuk · FINS POSI' };

export default async function HalamanMasuk() {
  const awal = await dataAwal();
  if (awal.me) redirect('/beranda');
  return <PenyediaAplikasi awal={{ me: null, settings: awal.settings }}><FormMasuk /></PenyediaAplikasi>;
}
