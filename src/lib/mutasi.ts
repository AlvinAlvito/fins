/* Pembaca file mutasi rekening (CSV / Excel) — dirancang untuk export internet banking Mandiri
   (kolom "Posting Date | Remark | Reference No | Debit | Credit", sering ada kolom kosong di antaranya),
   tetapi juga mengenali judul kolom berbahasa Indonesia (Tanggal, Keterangan, Debet, Kredit, Saldo)
   dan format satu kolom nominal + penanda DB/CR. Angka "120,000.00" maupun "120.000,00" dikenali. */
import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';
import { gagal } from './http';

export type BarisMutasi = { waktu: string; tanggal: string; keterangan: string; referensi: string; debit: number; kredit: number; saldo: number | null };

const norm = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const POLA = {
  tanggal: /^(posting date|tanggal( transaksi)?|tgl( transaksi)?|transaction date|date|waktu|tanggal & waktu|tanggal dan waktu)$/,
  keterangan: /^(remark|remarks|keterangan|description|deskripsi|uraian|uraian transaksi|transaction description|berita)$/,
  referensi: /^(reference no\.?|reference|no\.? referensi|referensi|ref\.? no\.?|no\.? ref)$/,
  debit: /^(debit|debet|db|mutasi debit|debit amount|keluar)$/,
  kredit: /^(credit|kredit|cr|mutasi kredit|credit amount|masuk)$/,
  nominal: /^(amount|nominal|jumlah|mutasi)$/,
  dk: /^(d\/k|db\/cr|dr\/cr|tipe|type|jenis)$/,
  saldo: /^(balance|saldo|saldo akhir|ending balance)$/,
};

/* "120,000.00" / "120.000,00" / "120000" / angka Excel -> number */
export function angkaUang(v: unknown): number {
  if (typeof v === 'number') return Math.round(v * 100) / 100;
  let s = String(v ?? '').trim();
  if (!s || s === '-') return 0;
  const negatif = /^\(.*\)$/.test(s) || /^-/.test(s) || /\bDB\b/i.test(s);
  s = s.replace(/[^\d.,]/g, '');
  if (!s) return 0;
  const titik = s.lastIndexOf('.'), koma = s.lastIndexOf(',');
  if (titik >= 0 && koma >= 0) s = titik > koma ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  else if (koma >= 0) s = /,\d{1,2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if ((s.match(/\./g) ?? []).length > 1 || /\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
  const n = Math.round(Number(s) * 100) / 100;
  return Number.isFinite(n) ? (negatif ? -n : n) : 0;
}

/* tanggal: "15/10/2026 02:11:34", "2026-11-02 02:10:04", "02 Nov 2026", "02-Nov-26", serial Excel, Date */
const BLN: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, agu: 8, agt: 8, ags: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, des: 12 };
const p2 = (n: number) => String(n).padStart(2, '0');
export function tanggalWaktu(v: unknown): string | null {
  if (v instanceof Date && !isNaN(+v)) return `${v.getFullYear()}-${p2(v.getMonth() + 1)}-${p2(v.getDate())} ${p2(v.getHours())}:${p2(v.getMinutes())}:${p2(v.getSeconds())}`;
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = XLSX.SSF.parse_date_code(v);
    return d ? `${d.y}-${p2(d.m)}-${p2(d.d)} ${p2(d.H)}:${p2(d.M)}:${p2(Math.floor(d.S))}` : null;
  }
  const s = String(v ?? '').trim();
  if (!s) return null;
  const jam = /(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?/.exec(s.replace(/^\S+\s*/, ''));
  const j = jam ? `${p2(+jam[1])}:${jam[2]}:${jam[3] ?? '00'}` : '00:00:00';
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${p2(+m[2])}-${p2(+m[3])} ${j}`;
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/.exec(s);
  if (m) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return `${y}-${p2(+m[2])}-${p2(+m[1])} ${j}`; }
  m = /^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-](\d{2,4})/.exec(s);
  if (m && BLN[m[2].toLowerCase()]) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return `${y}-${p2(BLN[m[2].toLowerCase()])}-${p2(+m[1])} ${j}`; }
  return null;
}

/* baca berkas -> baris mutasi. Semua sheet diperiksa; sheet pertama yang punya judul kolom dikenali dipakai. */
export function bacaMutasi(buf: Buffer): { baris: BarisMutasi[]; sheet: string; lewati: number } {
  let wb: XLSX.WorkBook;
  // CSV dibaca sebagai teks apa adanya: tanggal "02/11/2026" harus 2 November (format Indonesia), bukan 11 Februari
  const teks = !(buf[0] === 0x50 && buf[1] === 0x4b) && !(buf[0] === 0xd0 && buf[1] === 0xcf);
  try { wb = XLSX.read(buf, { type: 'buffer', cellDates: true, raw: teks }); } catch { gagal('Berkas tidak bisa dibaca. Gunakan export CSV atau Excel dari internet banking.'); }
  for (const nama of wb.SheetNames) {
    const data = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[nama], { header: 1, defval: '', raw: true, blankrows: false });
    // cari baris judul dalam 30 baris pertama
    for (let h = 0; h < Math.min(30, data.length); h++) {
      const kepala = (data[h] ?? []).map(norm);
      const cari = (p: RegExp) => kepala.findIndex((x) => p.test(x));
      const kol = { tanggal: cari(POLA.tanggal), keterangan: cari(POLA.keterangan), referensi: cari(POLA.referensi), debit: cari(POLA.debit),
        kredit: cari(POLA.kredit), nominal: cari(POLA.nominal), dk: cari(POLA.dk), saldo: cari(POLA.saldo) };
      if (kol.tanggal < 0 || (kol.kredit < 0 && kol.nominal < 0)) continue;
      const baris: BarisMutasi[] = [];
      let lewati = 0;
      for (const r of data.slice(h + 1)) {
        const waktu = tanggalWaktu(r[kol.tanggal]);
        if (!waktu) { if (r.some((c) => String(c).trim())) lewati++; continue; }
        // Mandiri: nilai kadang bergeser ke kolom kosong sebelahnya (sel gabungan) -> ambil sel terisi pertama mulai kolom judul
        const ambil = (i: number) => { if (i < 0) return ''; for (let k = i; k < Math.min(i + 3, r.length); k++) { const v = r[k]; if (String(v ?? '').trim()) return v; if (k > i && String(kepala[k] ?? '')) break; } return ''; };
        let debit = Math.abs(angkaUang(ambil(kol.debit))), kredit = Math.abs(angkaUang(ambil(kol.kredit)));
        if (kol.kredit < 0 && kol.nominal >= 0) {
          const n = angkaUang(ambil(kol.nominal)), dk = norm(ambil(kol.dk));
          if (/^(d|db|dr|debit|debet)$/.test(dk) || n < 0) debit = Math.abs(n); else kredit = Math.abs(n);
        }
        if (!debit && !kredit) { lewati++; continue; }
        const saldoTeks = ambil(kol.saldo);
        baris.push({ waktu, tanggal: waktu.slice(0, 10), keterangan: String(ambil(kol.keterangan)).replace(/\s+/g, ' ').trim().slice(0, 500),
          referensi: String(ambil(kol.referensi)).trim().replace(/^-$/, '').slice(0, 120), debit, kredit, saldo: String(saldoTeks).trim() ? angkaUang(saldoTeks) : null });
      }
      if (baris.length) return { baris, sheet: nama, lewati };
    }
  }
  gagal('Kolom mutasi tidak dikenali. Pastikan file berisi kolom tanggal (Posting Date / Tanggal) serta Debit & Credit (Kredit).');
}

/* penanda unik mutasi: rekening + waktu + keterangan + referensi + nominal + urutan kemunculan
   (dua transaksi identik di detik yang sama tetap dihitung dua) */
export function sidikMutasi(rekeningId: number, b: BarisMutasi, ke: number): string {
  return createHash('sha1').update([rekeningId, b.waktu, b.keterangan.toLowerCase(), b.referensi, b.debit.toFixed(2), b.kredit.toFixed(2), ke].join('|')).digest('hex');
}
