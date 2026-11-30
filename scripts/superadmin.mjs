/* Membuat / mereset akun superadmin FINS dari baris perintah:
     node scripts/superadmin.mjs <username> "<Nama Lengkap>" <password>
   Akun yang sudah ada: password direset & dijadikan superadmin aktif (wajib ganti password saat login). */
import bcrypt from 'bcryptjs';
import { koneksi } from './env.mjs';

const [username, nama, password] = process.argv.slice(2);
if (!username || !nama || !password || password.length < 10) {
  console.error('Pakai: node scripts/superadmin.mjs <username> "<Nama>" <password minimal 10 karakter>');
  process.exit(1);
}
const db = await koneksi();
const hash = await bcrypt.hash(password, 11);
const [ada] = await db.query('SELECT id FROM users WHERE username=?', [username.toLowerCase()]);
if (ada.length) await db.query("UPDATE users SET nama=?, peran='superadmin', aktif=1, password_hash=?, wajib_ganti=1, sesi_versi=sesi_versi+1, gagal_login=0, kunci_sampai=NULL WHERE id=?", [nama, hash, ada[0].id]);
else await db.query("INSERT INTO users (username, nama, peran, password_hash, wajib_ganti) VALUES (?,?,'superadmin',?,1)", [username.toLowerCase(), nama, hash]);
await db.end();
console.log(`Superadmin ${username} siap (wajib ganti password saat login pertama).`);
