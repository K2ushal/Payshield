import { totp } from '../lib/crypto.mjs';

const names = ['customer', 'second', 'merchant', 'other', 'admin'];
const index = names.indexOf(process.argv[2]);
if (index < 0) throw new Error('Choose customer, second, merchant, other or admin');
console.log(totp(Buffer.from(String(index + 1) + '2345678901234567890')));
