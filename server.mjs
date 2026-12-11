import {createServer} from 'node:http';
import {readFileSync, mkdirSync, existsSync} from 'node:fs';
import {readFile, writeFile, rename, unlink} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {createHash, randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import worker from './dist/server/index.js';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const origin = new URL(process.env.BASE_URL || 'http://localhost:' + port).origin;
const secure = origin.startsWith('https://') ? '; Secure' : '';
const sessionMs = 8 * 60 * 60 * 1000;
const sessions = new Map();
const attempts = new Map();
const hashPassword = promisify(scrypt);

mkdirSync('data', {recursive:true,mode:0o700});
const database = new DatabaseSync('data/catalogue.sqlite');
database.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
if (!database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='jewellery_catalogue'").get()) {
  database.exec(readFileSync('drizzle/0000_jewellery_catalogue.sql','utf8'));
}

const DB = {prepare(sql) {
  const statement = database.prepare(sql);
  const bind = args => ({
    bind: (...values) => bind(values),
    all: async () => ({results:statement.all(...args)}),
    first: async () => statement.get(...args),
    run: async () => ({meta:statement.run(...args)}),
  });
  return bind([]);
}};

function sessionId(request) {
  const cookie = request.headers.get('cookie') || '';
  return /(?:^|;\s*)gupta_admin=([A-Za-z0-9_-]{43})(?:;|$)/.exec(cookie)?.[1];
}

function isAdmin(request) {
  return (sessions.get(sessionId(request)) || 0) > Date.now();
}

function redirect(location, cookie) {
  const headers = {'location':location,'cache-control':'no-store'};
  if (cookie) headers['set-cookie'] = cookie;
  return new Response(null,{status:303,headers});
}

function loginPage(error = '', status = 200) {
  return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Admin sign-in | Gupta’s</title><link rel="stylesheet" href="/style.css"><main class="login-panel"><a href="/">Gupta’s Rental Jewellery</a><h1>Admin sign-in</h1>' +
    (error ? '<p role="alert">' + error + '</p>' : '') +
    '<form action="/admin/login" method="post"><label>Username<input name="username" autocomplete="username" required maxlength="48"></label><label>Password<input name="password" type="password" autocomplete="current-password" required maxlength="128"></label><button class="cta" type="submit">Sign in</button></form></main></html>',
    {status,headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','x-frame-options':'DENY'}});
}

async function login(request, address) {
  const now = Date.now();
  const attempt = attempts.get(address);
  if (attempt?.until > now && attempt.count >= 8) return loginPage('Too many attempts. Try again in 10 minutes.',429);
  let account;
  try {
    account = JSON.parse(readFileSync('data/admin.json','utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return loginPage('Admin setup is required. Run npm run setup on the server.',503);
  }
  attempts.set(address, {
    count: attempt?.until > now ? attempt.count + 1 : 1,
    until: attempt?.until > now ? attempt.until : now + 10 * 60 * 1000,
  });
  const form = new URLSearchParams(await request.text());
  const username = form.get('username');
  const password = form.get('password') || '';
  const computed = await hashPassword(password.slice(0,128), account.salt, 64);
  const matches = timingSafeEqual(computed, Buffer.from(account.hash,'hex'));
  if (!matches || account.username !== username || password.length > 128) {
    return loginPage('Username or password is incorrect.',401);
  }
  attempts.delete(address);
  sessions.delete(sessionId(request));
  const token = randomBytes(32).toString('base64url');
  sessions.set(token, now + sessionMs);
  return redirect('/admin', 'gupta_admin=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800' + secure);
}

const maxImageBytes = 6 * 1024 * 1024;
const mediaRoute = /^\/media\/([a-f0-9]{64}\.(?:jpg|png|webp))$/;
const mediaTypes = {jpg:'image/jpeg', png:'image/png', webp:'image/webp'};
mkdirSync('data/media', {recursive:true,mode:0o700});

function imageExtension(bytes) {
  if (bytes.length < 24) return null;
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
      bytes.at(-2) === 255 && bytes.at(-1) === 217) return 'jpg';
  if (bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) &&
      bytes.toString('ascii',12,16) === 'IHDR') return 'png';
  if (bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP' &&
      bytes.readUInt32LE(4) + 8 === bytes.length) return 'webp';
  return null;
}

function mediaExists(path) {
  const match = mediaRoute.exec(path);
  return Boolean(match && existsSync('data/media/' + match[1]));
}

async function uploadImage(request) {
  if (!isAdmin(request) || request.headers.get('origin') !== origin) {
    return Response.json({error:'Admin sign-in is required.'},{status:403});
  }
  if (request.method !== 'POST') return new Response('Method not allowed',{status:405});
  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.length > maxImageBytes) return Response.json({error:'Image must be 6 MB or smaller.'},{status:413});
  const extension = imageExtension(bytes);
  if (!extension) return Response.json({error:'Choose a JPEG, PNG or WebP image.'},{status:415});
  const filename = createHash('sha256').update(bytes).digest('hex') + '.' + extension;
  // Complete the write before publishing the file; repeated uploads reuse the same address.
  const path = 'data/media/' + filename;
  if (!existsSync(path)) {
    const temporary = path + '.' + randomBytes(8).toString('hex') + '.tmp';
    await writeFile(temporary,bytes,{flag:'wx',mode:0o600});
    try {
      await rename(temporary,path);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      if (!existsSync(path)) throw error;
    }
  }
  return Response.json({image:'/media/' + filename},{status:201});
}

async function serveImage(request, filename) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed',{status:405});
  const data = await readFile('data/media/' + filename).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!data) return new Response('Not found',{status:404});
  return new Response(request.method === 'HEAD' ? null : data,{headers:{
    'content-type':mediaTypes[filename.split('.').at(-1)],
    'content-length':String(data.length),
    'cache-control':'public, max-age=31536000, immutable',
    'x-content-type-options':'nosniff',
  }});
}

async function route(request, address) {
  const path = new URL(request.url).pathname;
  if (path === '/api/admin/image') return uploadImage(request);
  const media = mediaRoute.exec(path);
  if (media) return serveImage(request,media[1]);
  if (path === '/admin/login' || path === '/admin/logout') {
    if (path === '/admin/login' && request.method === 'GET') return isAdmin(request) ? redirect('/admin') : loginPage();
    if (request.method !== 'POST') return new Response('Method not allowed',{status:405});
    if (request.headers.get('origin') !== origin) return new Response('Invalid request origin',{status:403});
    if (path === '/admin/login') return login(request,address);
    sessions.delete(sessionId(request));
    return redirect('/admin/login','gupta_admin=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' + secure);
  }
  if (['/admin','/admin/','/admin.html'].includes(path) && !isAdmin(request)) return redirect('/admin/login');
  return worker.fetch(request,{DB,isAdmin,mediaExists});
}

setInterval(() => {
  const now = Date.now();
  for (const [id,expires] of sessions) if (expires <= now) sessions.delete(id);
  for (const [address,attempt] of attempts) if (attempt.until <= now) attempts.delete(address);
},60000).unref();

createServer(async (incoming, outgoing) => {
  try {
    if (!incoming.url?.startsWith('/') || incoming.url.startsWith('//')) {
      outgoing.writeHead(400).end();
      return;
    }
    const headers = new Headers();
    for (const [key,value] of Object.entries(incoming.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
    const options = {method:incoming.method,headers};
    if (!['GET','HEAD'].includes(incoming.method)) {
      const chunks = [];
      let size = 0;
      const limit = new URL(origin + incoming.url).pathname === '/api/admin/image' ? maxImageBytes : 16384;
      if (Number(incoming.headers['content-length']) > limit) {
        outgoing.writeHead(413).end();
        return;
      }
      for await (const chunk of incoming) {
        size += chunk.length;
        if (size > limit) {
          outgoing.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      options.body = Buffer.concat(chunks);
    }
    const response = await route(new Request(origin + incoming.url, options),incoming.socket.remoteAddress || '');
    outgoing.writeHead(response.status,Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    if (!outgoing.headersSent) outgoing.writeHead(500);
    outgoing.end('Request failed');
  }
}).listen(port,host,() => console.log('Gupta’s Jewellery: ' + origin + ' · Admin: ' + origin + '/admin'));
