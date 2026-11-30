'use client';
/* utilitas tampilan FINS */
export const WARNA_STATUS: Record<string, string> = {
  verifikasi: 'b-amber', revisi: 'b-purple', direktur: 'b-amber', pencairan: 'b-blue', lpj: 'b-gray', lpj_review: 'b-amber',
  selesai: 'b-green', ditolak: 'b-red', batal: 'b-gray',
};
export const bacaBerkas = (f: File) => new Promise<string>((ok, gagal) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => gagal(new Error('Gagal membaca berkas')); r.readAsDataURL(f); });
export const tglJam = (s?: string | null) => (s ? String(s).slice(0, 16).replace('T', ' ') : '-');
export const ukuranBerkas = (n: number) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
export const angkaDariTeks = (t: string) => Number(String(t).replace(/[^\d]/g, '')) || 0;
