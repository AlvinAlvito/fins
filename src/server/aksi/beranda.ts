/* Ringkasan beranda FINS + angka penanda menu */
import { q, q1 } from '@/lib/db';
import { need } from '@/lib/aturan';
import { saldoRekening } from './kas';
import { LABEL_STATUS, type Status } from './pengajuan';
import { LABEL_KLAIM } from './klaim';
import type { KumpulanAksi } from '../daftar';

const uang = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;

export const aksiBeranda: KumpulanAksi = {
  async beranda() {
    await need();
    const st = Object.fromEntries((await q('SELECT status, COUNT(*) n, COALESCE(SUM(total),0) t FROM pengajuan_dana GROUP BY status')).map((x) => [x.status, { n: Number(x.n), total: uang(x.t) }]));
    const bulan = await q1(`SELECT COALESCE(SUM(IF(arah='keluar', nominal, 0)),0) keluar, COALESCE(SUM(IF(arah='masuk', nominal, 0)),0) masuk,
      COALESCE(SUM(IF(sumber IN ('pencairan','klaim') AND arah='keluar', nominal, 0)),0) cair FROM transaksi_kas WHERE batal=0 AND tanggal >= DATE_FORMAT(CURDATE(),'%Y-%m-01')`);
    // pencairan per divisi tahun ini: pengajuan dana + refund + cashback
    const divisi = await q(`SELECT divisi, COUNT(*) n, COALESCE(SUM(cair_nominal),0) cair FROM (
        SELECT divisi, cair_nominal, cair_tanggal FROM pengajuan_dana UNION ALL SELECT divisi, cair_nominal, cair_tanggal FROM klaim
      ) x WHERE cair_tanggal >= DATE_FORMAT(CURDATE(),'%Y-01-01') AND divisi<>'' GROUP BY divisi ORDER BY cair DESC LIMIT 10`);
    // pengajuan terbaru dari ketiga jenis (dana, refund, cashback)
    const terbaru = await q(`SELECT * FROM (
        SELECT 'dana' jenis, id, nomor, pengaju_nama, divisi, nama_kebutuhan judul, total nominal, status, COALESCE(diterima_at, created_at) waktu FROM pengajuan_dana
        UNION ALL SELECT jenis, id, nomor, pengaju_nama, divisi, IF(jenis='cashback' AND sekolah<>'', sekolah, penerima_nama), nominal, status, COALESCE(diterima_at, created_at) FROM klaim
      ) x ORDER BY waktu DESC, id DESC LIMIT 8`);
    const lpjTelat = await q1(`SELECT COUNT(*) n FROM pengajuan_dana WHERE status='lpj' AND cair_tanggal < DATE_SUB(CURDATE(), INTERVAL (SELECT CAST(v AS UNSIGNED) FROM settings WHERE k='lpj_hari') DAY)`);
    const mutasiBaru = await q1("SELECT COUNT(*) n FROM mutasi_bank WHERE status='baru'");
    // kartu "menunggu" per jenis = isi tab "Menunggu" di menu masing-masing (belum selesai / ditolak / dibatalkan)
    const menunggu: Record<string, { n: number; total: number; rinci: Record<string, number> }> = {
      dana: { n: 0, total: 0, rinci: {} }, refund: { n: 0, total: 0, rinci: {} }, cashback: { n: 0, total: 0, rinci: {} } };
    for (const r of await q(`SELECT 'dana' jenis, status, COUNT(*) n, COALESCE(SUM(total),0) t FROM pengajuan_dana WHERE status NOT IN ('selesai','ditolak','batal') GROUP BY status
        UNION ALL SELECT jenis, status, COUNT(*), COALESCE(SUM(nominal),0) FROM klaim WHERE status NOT IN ('selesai','ditolak','batal') GROUP BY jenis, status`)) {
      const m = menunggu[r.jenis]; if (!m) continue;
      m.n += Number(r.n); m.total = uang(m.total + uang(r.t)); m.rinci[r.status] = Number(r.n);
    }
    return {
      status: st, label: LABEL_STATUS,
      bulanIni: { keluar: uang(bulan?.keluar), masuk: uang(bulan?.masuk), cair: uang(bulan?.cair) },
      rekening: (await saldoRekening()).filter((r) => r.aktif).map((r) => ({ id: r.id, nama: r.nama, jenis: r.jenis, nomor: r.nomor, saldo: uang(r.saldo), saldoBank: r.saldo_bank == null ? null : uang(r.saldo_bank), mutasiBaru: Number(r.mutasi_baru) })),
      divisi: divisi.map((d) => ({ divisi: d.divisi, n: Number(d.n), cair: uang(d.cair) })),
      terbaru: terbaru.map((p) => ({ id: p.id, jenis: p.jenis, nomor: p.nomor, pengaju: p.pengaju_nama, divisi: p.divisi, kebutuhan: p.judul, total: uang(p.nominal), status: p.status,
        statusLabel: (p.jenis === 'dana' ? LABEL_STATUS[p.status as Status] : LABEL_KLAIM[p.status]) ?? p.status, waktu: p.waktu })),
      lpjTelat: Number(lpjTelat?.n ?? 0), mutasiBaru: Number(mutasiBaru?.n ?? 0), menunggu,
    };
  },
  /* angka di menu samping */
  async penanda() {
    await need();
    const r = await q1(`SELECT SUM(status IN ('verifikasi','direktur','pencairan','lpj_review')) pd FROM pengajuan_dana`);
    const m = await q1("SELECT COUNT(*) n FROM mutasi_bank WHERE status='baru'");
    const k = await q1(`SELECT SUM(jenis='refund' AND status IN ('verifikasi','direktur','pencairan')) rf, SUM(jenis='cashback' AND status IN ('verifikasi','direktur','pencairan')) cb FROM klaim`);
    return { pengajuan: Number(r?.pd ?? 0), mutasi: Number(m?.n ?? 0), refund: Number(k?.rf ?? 0), cashback: Number(k?.cb ?? 0) };
  },
};
