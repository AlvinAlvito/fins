/* Kerja latar belakang FINS: mengirim ulang pesan integrasi ke HRIS yang tertunda (setiap 30 detik). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.INTEGRASI_MATI === '1') return;
  const g = globalThis as unknown as { __finsOutbox?: NodeJS.Timeout };
  if (g.__finsOutbox) return;
  const { prosesOutbox } = await import('./lib/integrasi');
  g.__finsOutbox = setInterval(() => { prosesOutbox().catch((e) => console.error('[outbox]', e)); }, 30_000);
}
