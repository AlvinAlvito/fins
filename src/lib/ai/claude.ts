/* Klien Claude (Anthropic) — AI utama FINS (sama dengan HRIS). Groq tetap menjadi cadangan bila Claude gagal
   (kunci kedaluwarsa / saldo habis / gangguan), jadi fitur AI tidak berhenti total. */
import Anthropic from '@anthropic-ai/sdk';

/* model per jenis tugas (hemat biaya): bisa diganti lewat .env.local tanpa ubah kode
   - asisten : AI Asisten (memilih & memanggil alat data, merangkum)      -> Sonnet 5.5
   - soal    : menyusun soal tes & memeriksa kunci jawaban (harus teliti)   -> Sonnet 5.5
   - ringan  : analisis CV, saran kualifikasi lowongan (ekstraksi sederhana) -> Haiku 5.5 */
export type KelasAi = 'asisten' | 'soal' | 'ringan';
const MODEL_BAWAAN: Record<KelasAi, string> = { asisten: 'claude-sonnet-5-5', soal: 'claude-sonnet-5-5', ringan: 'claude-haiku-5-5' };
export const modelClaude = (k: KelasAi) => process.env['ANTHROPIC_MODEL_' + k.toUpperCase()] || MODEL_BAWAAN[k];
export const adaClaude = () => !!process.env.ANTHROPIC_API_KEY;

let klien: Anthropic | null = null;
export function claude(): Anthropic {
  if (!klien) klien = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 120_000, maxRetries: 1 });
  return klien;
}

/* parameter bersama: penolakan oleh pengaman model dialihkan otomatis ke model cadangan di sisi server */
export const FALLBACK = (): { betas: Anthropic.Beta.AnthropicBeta[]; fallbacks: 'default' } => ({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });

export type Upaya = 'low' | 'medium' | 'high';

/* satu permintaan teks (tanpa alat); hasilnya gabungan blok teks */
export async function claudeTeks(sistem: string, pengguna: string, maksToken: number, upaya: Upaya = 'low', kelas: KelasAi = 'ringan'): Promise<string> {
  const r = await claude().beta.messages.stream({
    ...FALLBACK(), model: modelClaude(kelas), max_tokens: maksToken, system: sistem, output_config: { effort: upaya },
    messages: [{ role: 'user', content: pengguna }],
  }).finalMessage();
  if (r.stop_reason === 'refusal') throw new Error('Claude menolak permintaan');
  if (r.stop_reason === 'max_tokens') throw new Error('Jawaban Claude terpotong (max_tokens)');
  return r.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
}
