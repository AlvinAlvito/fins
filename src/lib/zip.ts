/* Pembuat berkas ZIP sederhana (metode "store", tanpa kompresi — foto/PDF sudah terkompresi).
   Nama berkas UTF-8 (bit 11) agar huruf non-ASCII tetap terbaca di Windows/macOS. */
const TABEL_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = TABEL_CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/* tanggal & jam DOS dari waktu WIB sekarang */
function waktuDos(d = new Date(Date.now() + 7 * 3600_000)) {
  return { jam: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2),
    tgl: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate() };
}

export function buatZip(berkas: { nama: string; isi: Buffer }[]): Buffer {
  const { jam, tgl } = waktuDos();
  const bagian: Buffer[] = [], pusat: Buffer[] = [];
  let posisi = 0;
  for (const f of berkas) {
    const nama = Buffer.from(f.nama, 'utf8'), crc = crc32(f.isi), n = f.isi.length;
    const lokal = Buffer.alloc(30);
    lokal.writeUInt32LE(0x04034b50, 0); lokal.writeUInt16LE(20, 4); lokal.writeUInt16LE(0x0800, 6); lokal.writeUInt16LE(0, 8);
    lokal.writeUInt16LE(jam, 10); lokal.writeUInt16LE(tgl, 12); lokal.writeUInt32LE(crc, 14); lokal.writeUInt32LE(n, 18); lokal.writeUInt32LE(n, 22);
    lokal.writeUInt16LE(nama.length, 26); lokal.writeUInt16LE(0, 28);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(0, 10);
    c.writeUInt16LE(jam, 12); c.writeUInt16LE(tgl, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(n, 20); c.writeUInt32LE(n, 24);
    c.writeUInt16LE(nama.length, 28); c.writeUInt32LE(posisi, 42);
    bagian.push(lokal, nama, f.isi); pusat.push(c, nama);
    posisi += 30 + nama.length + n;
  }
  const ukPusat = pusat.reduce((a, b) => a + b.length, 0), akhir = Buffer.alloc(22);
  akhir.writeUInt32LE(0x06054b50, 0); akhir.writeUInt16LE(berkas.length, 8); akhir.writeUInt16LE(berkas.length, 10);
  akhir.writeUInt32LE(ukPusat, 12); akhir.writeUInt32LE(posisi, 16);
  return Buffer.concat([...bagian, ...pusat, akhir]);
}
