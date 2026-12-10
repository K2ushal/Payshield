import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { encryptSecret, passwordHash } from '../lib/crypto.mjs';

const [rawEmail, role, displayName] = process.argv.slice(2);
const email = rawEmail?.trim().toLowerCase();
if (!email || email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ||
    !['customer', 'merchant', 'admin'].includes(role) || !displayName?.trim() || displayName.length > 80) {
  throw new Error('Usage: npm run account:create -- email role "Display name" with password on stdin');
}
if (process.stdin.isTTY) throw new Error('Supply the password through stdin without echoing it');
let password = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) {
  password += chunk;
  if (password.length > 130) throw new Error('Password is too long');
}
password = password.replace(/\r?\n$/, '');
if (password.length < 12 || password.length > 128) throw new Error('Password must have 12 to 128 characters');
const secret = randomBytes(20);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query(
    'INSERT INTO users(email,display_name,role,password_hash,mfa_secret) VALUES ($1,$2,$3,$4,$5)',
    [email, displayName.trim(), role, await passwordHash(password), encryptSecret(secret, email)]
  );
} finally {
  await db.end();
}
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const bits = Array.from(secret, byte => byte.toString(2).padStart(8, '0')).join('');
const base32 = bits.match(/.{5}/g).map(part => alphabet[parseInt(part, 2)]).join('');
const account = encodeURIComponent('PayShield:' + email);
console.log('Store this one-time enrollment URI securely.');
console.log('otpauth://totp/' + account + '?secret=' + base32 + '&issuer=PayShield');
