import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { randomBytes, scryptSync } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

const args = process.argv.slice(2);
const username = args.find(arg => !arg.startsWith('--')) || 'admin';
const choose = args.includes('--choose');
const replace = args.includes('--replace');
if (!/^[a-zA-Z0-9_.-]{3,48}$/.test(username)) {
  console.error('Choose a username of 3–48 letters, numbers, dots, underscores or hyphens.');
  process.exit(1);
}

let password;
if (choose) {
  const silent = new Writable({write(_chunk,_encoding,done){done();}});
  const input = createInterface({input:process.stdin,output:silent,terminal:Boolean(process.stdin.isTTY)});
  process.stdout.write('Enter admin password (hidden): ');
  try {
    password = await input.question('');
  } finally {
    input.close();
    process.stdout.write('\n');
  }
  if (password.length < 8 || password.length > 128) {
    console.error('Use a password of 8–128 characters.');
    process.exit(1);
  }
} else {
  password = randomBytes(21).toString('base64url');
}

const salt = randomBytes(16).toString('hex');
const hash = scryptSync(password,salt,64).toString('hex');
await mkdir('data',{recursive:true,mode:0o700});
const location = 'data/admin.json';
const record = JSON.stringify({username,salt,hash});
try {
  if (replace) {
    const temporary = location + '.' + randomBytes(8).toString('hex') + '.tmp';
    await writeFile(temporary,record,{mode:0o600,flag:'wx'});
    try { await rename(temporary,location); }
    catch (error) { await unlink(temporary).catch(()=>{}); throw error; }
  } else await writeFile(location,record,{mode:0o600,flag:'wx'});
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.error('Admin credentials already exist. Use --replace if you intend to change them.');
  process.exit(1);
}
console.log('Admin username: ' + username);
if (!choose) console.log('Admin password: ' + password);
console.log('Only the password hash is stored.');
