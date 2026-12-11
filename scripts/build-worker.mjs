import {mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {extname, join} from 'node:path';

const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webp':'image/webp'};
const assets = {};
async function collect(directory, prefix = '') {
  for (const entry of await readdir(directory, {withFileTypes:true})) {
    const local = join(directory, entry.name);
    const pathname = prefix + '/' + entry.name;
    if (entry.isDirectory()) await collect(local, pathname);
    else {
      const type = types[extname(entry.name)];
      if (!type) throw new Error('Unsupported static asset: ' + pathname);
      assets[pathname] = {type, data:(await readFile(local)).toString('base64')};
    }
  }
}
await collect('site');
const defaults = await readFile('worker/default-catalogue.js','utf8');
const worker = await readFile('worker/index.js','utf8');
await mkdir('dist/server',{recursive:true});
await writeFile('dist/server/index.js', 'const assets = '+JSON.stringify(assets)+';\n'+defaults+worker);
