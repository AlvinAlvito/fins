/* Mutasi rekening bank (Mandiri): upload CSV/Excel → disimpan tanpa duplikat → dicocokkan.
   Pencocokan otomatis (hanya bila kandidatnya tepat satu):
   - uang keluar (debit)  ↔ transaksi kas keluar yang belum punya mutasi (mis. pencairan Pengajuan Dana): nominal sama, tanggal ±3 hari
   - uang masuk (kredit)  ↔ tagihan yang belum lunas (mis. pendaftaran kompetisi): nominal sama, tanggal ±7 hari (atau tanpa tanggal)
                          ↔ transaksi kas masuk yang belum punya mutasi
   Selebihnya ditinjau manual: dicocokkan dengan saran, dicatat sebagai transaksi baru (dengan kategori), atau diabaikan. */
import { exec, q, q1, sisipkan, transaksi, type Baris } from '@/lib/db';
import { gagal, i, s } from '@/lib/http';
import { logAksi, need } from '@/lib/aturan';
import { bacaMutasi, sidikMutasi, angkaUang, tanggalWaktu } from '@/lib/mutasi';
import { dariDataUrl } from '@/lib/berkas';
import { POLA_TGL } from '@/lib/waktu';
import * as XLSX from 'xlsx';
import type { KumpulanAksi } from '../daftar';

const uang = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;
const selisihHari = (a: string, b: string) => Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 864e5;

async function kandidat(m: Baris): Promise<{ jenis: 'transaksi' | 'tagihan'; id: number; label: string; tanggal: string | null; nominal: number; skor: number }[]> {
  const hasil: { jenis: 'transaksi' | 'tagihan'; id: number; label: string; tanggal: string | null; nominal: number; skor: number }[] = [];
  const keluar = Number(m.debit) > 0, nominal = keluar ? Number(m.debit) : Number(m.kredit);
  const trx = await q(`SELECT t.*, pd.nomor FROM transaksi_kas t LEFT JOIN pengajuan_dana pd ON pd.id=t.pengajuan_id
    WHERE t.rekening_id=? AND t.batal=0 AND t.mutasi_id IS NULL AND t.arah=? AND t.nominal=? AND ABS(DATEDIFF(t.tanggal, ?)) <= ?`,
    [m.rekening_id, keluar ? 'keluar' : 'masuk', nominal, m.tanggal, keluar ? 3 : 7]);
  for (const t of trx) hasil.push({ jenis: 'transaksi', id: t.id, label: t.keterangan, tanggal: t.tanggal, nominal: uang(t.nominal), skor: selisihHari(t.tanggal, m.tanggal) === 0 ? 100 : 90 - selisihHari(t.tanggal, m.tanggal) * 5 });
  if (!keluar) {
    const tg = await q("SELECT * FROM tagihan WHERE status='belum' AND nominal=? AND (tanggal IS NULL OR ABS(DATEDIFF(tanggal, ?)) <= 7)", [nominal, m.tanggal]);
    for (const t of tg) {
      const nama = String(t.nama).toLowerCase().split(/\s+/).filter((x) => x.length > 2);
      const cocokNama = nama.some((x) => String(m.keterangan).toLowerCase().includes(x));
      hasil.push({ jenis: 'tagihan', id: t.id, label: `${t.nama}${t.kelompok ? ' · ' + t.kelompok : ''}${t.keterangan ? ' · ' + t.keterangan : ''}`, tanggal: t.tanggal, nominal: uang(t.nominal),
        skor: (t.tanggal ? (selisihHari(t.tanggal, m.tanggal) === 0 ? 85 : 75) : 65) + (cocokNama ? 15 : 0) });
    }
  }
  return hasil.sort((a, b) => b.skor - a.skor);
}

/* hubungkan satu mutasi dengan transaksi / tagihan */
async function hubungkan(m: Baris, jenis: 'transaksi' | 'tagihan', id: number, skor: number, oleh: string) {
  if (jenis === 'transaksi') {
    const r = await exec('UPDATE transaksi_kas SET mutasi_id=? WHERE id=? AND mutasi_id IS NULL AND batal=0', [m.id, id]);
    if (!r.affectedRows) gagal('Transaksi sudah terhubung dengan mutasi lain');
  } else {
    const t = await q1("SELECT * FROM tagihan WHERE id=? AND status='belum'", [id]);
    if (!t) gagal('Tagihan sudah lunas atau tidak ditemukan');
    await exec("UPDATE tagihan SET status='lunas', mutasi_id=? WHERE id=?", [m.id, id]);
    // uang masuk juga dicatat sebagai transaksi kas agar saldo bertambah
    const kat = await q1("SELECT id FROM kategori_biaya WHERE nama='Pendaftaran kompetisi'");
    await sisipkan('transaksi_kas', { rekening_id: m.rekening_id, tanggal: m.tanggal, arah: 'masuk', nominal: m.kredit, keterangan: `${t.nama}${t.kelompok ? ' · ' + t.kelompok : ''}`.slice(0, 500),
      kategori_id: kat?.id ?? null, sumber: 'mutasi', mutasi_id: m.id, dibuat_nama: oleh });
  }
  await exec("UPDATE mutasi_bank SET status='cocok', cocok_jenis=?, cocok_id=?, cocok_skor=?, cocok_oleh=? WHERE id=?", [jenis, id, Math.max(0, Math.min(100, Math.round(skor))), oleh.slice(0, 120), m.id]);
}

export async function cocokkanOtomatis(rekeningId?: number): Promise<number> {
  const l = await q(`SELECT * FROM mutasi_bank WHERE status='baru'${rekeningId ? ' AND rekening_id=?' : ''} ORDER BY waktu LIMIT 5000`, rekeningId ? [rekeningId] : []);
  let n = 0;
  for (const m of l) {
    const k = await kandidat(m);
    // otomatis hanya bila tepat satu kandidat (atau satu yang jelas lebih kuat)
    if (k.length === 1 || (k.length > 1 && k[0].skor >= 90 && k[0].skor - k[1].skor >= 15)) {
      try { await transaksi(() => hubungkan(m, k[0].jenis, k[0].id, k[0].skor, 'otomatis')); n++; } catch { /* sudah dipakai mutasi lain */ }
    }
  }
  return n;
}

const barisMutasi = (m: Baris) => ({ id: m.id, rekeningId: m.rekening_id, rekening: m.rekening_nama ?? '', waktu: m.waktu, tanggal: m.tanggal, keterangan: m.keterangan, referensi: m.referensi,
  debit: uang(m.debit), kredit: uang(m.kredit), saldo: m.saldo == null ? null : uang(m.saldo), status: m.status, cocokJenis: m.cocok_jenis, cocokId: m.cocok_id,
  cocokSkor: m.cocok_skor, cocokOleh: m.cocok_oleh, cocokLabel: m.cocok_label ?? '', catatan: m.catatan });

export const aksiMutasi: KumpulanAksi = {
  /* upload file mutasi -> simpan baris baru (yang sudah ada dilewati) -> cocokkan otomatis */
  async mut_upload(m) {
    const u = await need(['finance']);
    const rek = await q1("SELECT * FROM rekening WHERE id=? AND aktif=1 AND jenis='bank'", [i(m, 'rekeningId')]);
    if (!rek) gagal('Pilih rekening bank tujuan mutasi');
    const buf = dariDataUrl(s(m, 'berkas'));
    if (buf.length > 10 * 1024 * 1024) gagal('Ukuran file maksimal 10 MB');
    const { baris, lewati } = bacaMutasi(buf);
    const kemunculan = new Map<string, number>();
    let baru = 0, ganda = 0;
    const nama = s(m, 'namaFile').slice(0, 200);
    const tgl = baris.map((b) => b.tanggal).sort();
    const batch = await sisipkan('mutasi_batch', { rekening_id: rek.id, nama_file: nama, jumlah: baris.length, tgl_awal: tgl[0], tgl_akhir: tgl[tgl.length - 1], oleh_nama: u.nama });
    for (const b of baris) {
      const kunci = [b.waktu, b.keterangan, b.referensi, b.debit, b.kredit].join('|');
      const ke = (kemunculan.get(kunci) ?? 0) + 1;
      kemunculan.set(kunci, ke);
      const r = await exec(`INSERT IGNORE INTO mutasi_bank (rekening_id, batch_id, waktu, tanggal, keterangan, referensi, debit, kredit, saldo, sidik) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [rek.id, batch, b.waktu, b.tanggal, b.keterangan, b.referensi, b.debit, b.kredit, b.saldo, sidikMutasi(rek.id, b, ke)]);
      if (r.affectedRows) baru++; else ganda++;
    }
    await exec('UPDATE mutasi_batch SET baru=?, ganda=? WHERE id=?', [baru, ganda, batch]);
    const cocok = await cocokkanOtomatis(rek.id);
    await logAksi(u, 'upload_mutasi', 'rekening', rek.id, `${nama}: ${baru} baru, ${ganda} sudah ada, ${cocok} cocok otomatis`);
    return { pesan: `${baru} mutasi baru disimpan${ganda ? `, ${ganda} sudah ada (dilewati)` : ''}${lewati ? `, ${lewati} baris bukan transaksi dilewati` : ''}. ${cocok} langsung cocok otomatis.`,
      baru, ganda, cocok, periode: [tgl[0], tgl[tgl.length - 1]] };
  },

  async mut_daftar(m) {
    await need();
    const w: string[] = [], p: unknown[] = [];
    if (i(m, 'rekeningId')) { w.push('m.rekening_id=?'); p.push(i(m, 'rekeningId')); }
    const st = s(m, 'status');
    if (['baru', 'cocok', 'diabaikan'].includes(st)) { w.push('m.status=?'); p.push(st); }
    if (s(m, 'arah') === 'masuk') w.push('m.kredit>0'); else if (s(m, 'arah') === 'keluar') w.push('m.debit>0');
    const dari = s(m, 'dari'), sampai = s(m, 'sampai');
    if (POLA_TGL.test(dari)) { w.push('m.tanggal>=?'); p.push(dari); }
    if (POLA_TGL.test(sampai)) { w.push('m.tanggal<=?'); p.push(sampai); }
    const cari = s(m, 'cari');
    if (cari) {
      const n = angkaUang(cari), k = '%' + cari.replace(/[\\%_]/g, '\\$&') + '%';
      w.push(`(m.keterangan LIKE ? OR m.referensi LIKE ?${n ? ' OR m.debit=? OR m.kredit=?' : ''})`); p.push(k, k, ...(n ? [n, n] : []));
    }
    const l = await q(`SELECT m.*, r.nama rekening_nama,
        CASE m.cocok_jenis WHEN 'transaksi' THEN (SELECT keterangan FROM transaksi_kas WHERE id=m.cocok_id) WHEN 'tagihan' THEN (SELECT nama FROM tagihan WHERE id=m.cocok_id) END cocok_label
      FROM mutasi_bank m JOIN rekening r ON r.id=m.rekening_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY m.waktu DESC, m.id DESC LIMIT 1000`, p);
    const ringkas = await q1(`SELECT SUM(status='baru') baru, SUM(status='cocok') cocok, SUM(status='diabaikan') diabaikan FROM mutasi_bank${i(m, 'rekeningId') ? ' WHERE rekening_id=?' : ''}`, i(m, 'rekeningId') ? [i(m, 'rekeningId')] : []);
    const batch = await q('SELECT b.*, r.nama rekening_nama FROM mutasi_batch b JOIN rekening r ON r.id=b.rekening_id ORDER BY b.id DESC LIMIT 10');
    return { item: l.map(barisMutasi), ringkas: { baru: Number(ringkas?.baru ?? 0), cocok: Number(ringkas?.cocok ?? 0), diabaikan: Number(ringkas?.diabaikan ?? 0) },
      batch: batch.map((b) => ({ id: b.id, rekening: b.rekening_nama, nama: b.nama_file, jumlah: b.jumlah, baru: b.baru, ganda: b.ganda, dari: b.tgl_awal, sampai: b.tgl_akhir, oleh: b.oleh_nama, waktu: b.created_at })) };
  },

  async mut_saran(m) {
    await need();
    const x = await q1('SELECT * FROM mutasi_bank WHERE id=?', [i(m, 'id')]);
    if (!x) gagal('Mutasi tidak ditemukan', 404);
    return { saran: await kandidat(x) };
  },

  async mut_cocokkan(m) {
    const u = await need(['finance']);
    const x = await q1("SELECT * FROM mutasi_bank WHERE id=? AND status='baru'", [i(m, 'id')]);
    if (!x) gagal('Mutasi sudah diproses');
    const jenis = s(m, 'jenis') === 'tagihan' ? 'tagihan' : 'transaksi', id = i(m, 'targetId');
    const k = (await kandidat(x)).find((c) => c.jenis === jenis && c.id === id);
    if (!k) gagal('Nominal / tanggal tidak cocok dengan mutasi ini');
    await transaksi(() => hubungkan(x, jenis, id, k.skor, u.nama));
    await logAksi(u, 'cocokkan_mutasi', 'mutasi', x.id, `${jenis} #${id}`);
    return { pesan: 'Mutasi dicocokkan' };
  },

  /* catat mutasi sebagai transaksi kas baru (satu atau banyak sekaligus) */
  async mut_catat(m) {
    const u = await need(['finance']);
    const ids = (Array.isArray(m.ids) ? m.ids : [m.id]).map((x: unknown) => Number(x)).filter((x: number) => x > 0).slice(0, 1000);
    if (!ids.length) gagal('Pilih mutasi');
    const kat = i(m, 'kategoriId') || null, ket = s(m, 'keterangan').slice(0, 500);
    let n = 0;
    for (const id of ids) {
      const x = await q1("SELECT * FROM mutasi_bank WHERE id=? AND status='baru'", [id]);
      if (!x) continue;
      await transaksi(async () => {
        const t = await sisipkan('transaksi_kas', { rekening_id: x.rekening_id, tanggal: x.tanggal, arah: Number(x.debit) > 0 ? 'keluar' : 'masuk', nominal: Number(x.debit) > 0 ? x.debit : x.kredit,
          keterangan: (ket || x.keterangan || x.referensi || 'Mutasi bank').slice(0, 500), kategori_id: kat, sumber: 'mutasi', mutasi_id: x.id, dibuat_nama: u.nama });
        await exec("UPDATE mutasi_bank SET status='cocok', cocok_jenis='transaksi', cocok_id=?, cocok_skor=100, cocok_oleh=? WHERE id=?", [t, u.nama, x.id]);
      });
      n++;
    }
    await logAksi(u, 'catat_mutasi', 'mutasi', null, `${n} mutasi dicatat sebagai transaksi`);
    return { pesan: `${n} mutasi dicatat sebagai transaksi kas` };
  },

  async mut_abaikan(m) {
    const u = await need(['finance']);
    const ids = (Array.isArray(m.ids) ? m.ids : [m.id]).map((x: unknown) => Number(x)).filter((x: number) => x > 0).slice(0, 1000);
    const alasan = s(m, 'alasan').slice(0, 500);
    if (!ids.length) gagal('Pilih mutasi');
    const r = await exec(`UPDATE mutasi_bank SET status='diabaikan', catatan=? WHERE status='baru' AND id IN (${ids.map(() => '?').join(',')})`, [alasan, ...ids]);
    await logAksi(u, 'abaikan_mutasi', 'mutasi', null, `${r.affectedRows} mutasi: ${alasan}`);
    return { pesan: `${r.affectedRows} mutasi diabaikan` };
  },

  /* lepas pencocokan (salah cocok) */
  async mut_lepas(m) {
    const u = await need(['finance']);
    const x = await q1('SELECT * FROM mutasi_bank WHERE id=?', [i(m, 'id')]);
    if (!x) gagal('Mutasi tidak ditemukan', 404);
    await transaksi(async () => {
      if (x.status === 'cocok' && x.cocok_jenis === 'tagihan') {
        await exec("UPDATE tagihan SET status='belum', mutasi_id=NULL WHERE id=?", [x.cocok_id]);
        await exec("UPDATE transaksi_kas SET batal=1, batal_alasan='Pencocokan mutasi dilepas' WHERE mutasi_id=? AND sumber='mutasi'", [x.id]);
      } else if (x.status === 'cocok') {
        // transaksi yang dibuat dari mutasi ini dibatalkan; transaksi lain (mis. pencairan) hanya dilepas tautannya
        await exec("UPDATE transaksi_kas SET batal=1, batal_alasan='Pencocokan mutasi dilepas' WHERE mutasi_id=? AND sumber='mutasi'", [x.id]);
        await exec('UPDATE transaksi_kas SET mutasi_id=NULL WHERE mutasi_id=?', [x.id]);
      }
      await exec("UPDATE mutasi_bank SET status='baru', cocok_jenis=NULL, cocok_id=NULL, cocok_skor=NULL, cocok_oleh='', catatan='' WHERE id=?", [x.id]);
    });
    await logAksi(u, 'lepas_mutasi', 'mutasi', x.id, '', x);
    return { pesan: 'Mutasi dikembalikan ke status belum dicocokkan' };
  },

  async mut_otomatis() {
    const u = await need(['finance']);
    const n = await cocokkanOtomatis();
    await logAksi(u, 'cocok_otomatis', 'mutasi', null, `${n} cocok`);
    return { pesan: n ? `${n} mutasi berhasil dicocokkan otomatis` : 'Tidak ada mutasi baru yang bisa dicocokkan otomatis' };
  },

  /* ---------- tagihan (pembayaran yang ditunggu) ---------- */
  async tagihan_daftar(m) {
    await need();
    const w: string[] = [], p: unknown[] = [];
    if (['belum', 'lunas', 'batal'].includes(s(m, 'status'))) { w.push('t.status=?'); p.push(s(m, 'status')); }
    if (s(m, 'kelompok')) { w.push('t.kelompok=?'); p.push(s(m, 'kelompok')); }
    const cari = s(m, 'cari');
    if (cari) { const k = '%' + cari.replace(/[\\%_]/g, '\\$&') + '%'; w.push('(t.nama LIKE ? OR t.keterangan LIKE ?)'); p.push(k, k); }
    const l = await q(`SELECT t.*, mb.waktu m_waktu, mb.keterangan m_ket FROM tagihan t LEFT JOIN mutasi_bank mb ON mb.id=t.mutasi_id
      ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY t.status='belum' DESC, t.id DESC LIMIT 2000`, p);
    const kelompok = (await q("SELECT kelompok, COUNT(*) n, SUM(status='lunas') lunas, SUM(IF(status='lunas', nominal, 0)) masuk FROM tagihan WHERE kelompok<>'' GROUP BY kelompok ORDER BY MAX(id) DESC")).map((x) => ({ nama: x.kelompok, n: Number(x.n), lunas: Number(x.lunas), masuk: uang(x.masuk) }));
    return { item: l.map((t) => ({ id: t.id, kelompok: t.kelompok, nama: t.nama, keterangan: t.keterangan, nominal: uang(t.nominal), tanggal: t.tanggal, status: t.status,
      mutasi: t.mutasi_id ? { waktu: t.m_waktu, keterangan: t.m_ket } : null })), kelompok };
  },

  /* impor tagihan dari Excel: kolom Nama, Nominal, Tanggal (opsional), Keterangan (opsional) */
  async tagihan_impor(m) {
    const u = await need(['finance']);
    const kelompok = s(m, 'kelompok').slice(0, 120);
    if (kelompok.length < 2) gagal('Isi nama kelompok tagihan (mis. JSO Sumut 2026)');
    let wb: XLSX.WorkBook;
    try { wb = XLSX.read(dariDataUrl(s(m, 'berkas')), { type: 'buffer', cellDates: true, raw: true }); } catch { gagal('File tidak bisa dibaca'); }
    const data = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: true, blankrows: false });
    const kepala = (data[0] ?? []).map((x) => String(x).toLowerCase().trim());
    const kol = (p: RegExp) => kepala.findIndex((x) => p.test(x));
    const iNama = kol(/nama|sekolah|pendaftar|peserta/), iNom = kol(/nominal|jumlah|bayar|biaya|total|harga/), iTgl = kol(/tanggal|tgl|waktu|timestamp/), iKet = kol(/keterangan|catatan|bidang|kelas|email|hp|wa/);
    if (iNama < 0 || iNom < 0) gagal('Kolom tidak dikenali. Baris pertama harus berisi judul kolom: Nama, Nominal, (Tanggal), (Keterangan).');
    let n = 0, lewat = 0;
    for (const r of data.slice(1)) {
      const nama = String(r[iNama] ?? '').trim(), nominal = angkaUang(r[iNom]);
      if (!nama || nominal <= 0) { lewat++; continue; }
      const t = iTgl >= 0 ? tanggalWaktu(r[iTgl]) : null;
      await sisipkan('tagihan', { kelompok, nama: nama.slice(0, 200), nominal, tanggal: t ? t.slice(0, 10) : null, keterangan: iKet >= 0 ? String(r[iKet] ?? '').slice(0, 500) : '', dibuat_nama: u.nama });
      n++;
      if (n >= 5000) break;
    }
    const cocok = await cocokkanOtomatis();
    await logAksi(u, 'impor_tagihan', 'tagihan', null, `${kelompok}: ${n} tagihan`);
    return { pesan: `${n} tagihan diimpor${lewat ? `, ${lewat} baris dilewati (nama / nominal kosong)` : ''}. ${cocok} mutasi langsung cocok.` };
  },

  async tagihan_batal(m) {
    const u = await need(['finance']);
    const r = await exec("UPDATE tagihan SET status='batal' WHERE id=? AND status='belum'", [i(m, 'id')]);
    if (!r.affectedRows) gagal('Tagihan sudah lunas atau tidak ditemukan');
    await logAksi(u, 'batal_tagihan', 'tagihan', i(m, 'id'));
    return { pesan: 'Tagihan dibatalkan' };
  },
};
