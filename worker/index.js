const seed = defaults.map(piece => ({
  ...piece, image: '/assets/set-' + piece.id + '.webp',
  displayImage: '/assets/display-' + piece.id + '.webp', revision: 0,
}));
const noCache = {'cache-control':'no-store', 'x-content-type-options':'nosniff'};
const json = (data, status = 200) => Response.json(data, {status, headers:noCache});

function serveAsset(path) {
  const asset = Object.hasOwn(assets, path) && assets[path];
  if (!asset) return new Response('Not found', {status:404});
  return new Response(Uint8Array.from(atob(asset.data), character => character.charCodeAt(0)), {
    headers:{...noCache, 'content-type':asset.type},
  });
}

async function catalogue(db) {
  const {results} = await db.prepare('SELECT id, name, category, description, image, revision, deleted FROM jewellery_catalogue ORDER BY id').all();
  const pieces = new Map(seed.map(piece => [piece.id, piece]));
  for (const {deleted, ...piece} of results) {
    if (deleted) pieces.delete(piece.id);
    else {
      const original = pieces.get(piece.id);
      if (original?.image === piece.image) piece.displayImage = original.displayImage;
      pieces.set(piece.id, piece);
    }
  }
  return [...pieces.values()];
}

function productFields(input, env) {
  if (!input || typeof input !== 'object') return null;
  const lengths = {name:100,category:65,description:1000,image:1500};
  const fields = {};
  for (const [key, limit] of Object.entries(lengths)) {
    const value = typeof input[key] === 'string' ? input[key].trim() : '';
    if (!value || value.length > limit) return null;
    fields[key] = value;
  }
  if (seed.some(piece => piece.image === fields.image) || env.mediaExists(fields.image)) return fields;
  try {
    const image = new URL(fields.image);
    return image.protocol === 'https:' && !image.username && !image.password ? fields : null;
  } catch {
    return null;
  }
}

async function updateCatalogue(request, env, path) {
  if (!env.isAdmin(request)) return json({error:'Admin sign-in is required.'},403);
  if (request.method === 'GET' && path === '/api/admin/jewellery') return json(await catalogue(env.DB));
  if (request.headers.get('origin') !== new URL(request.url).origin) return json({error:'Invalid request origin.'},403);
  if (!request.headers.get('content-type')?.startsWith('application/json')) return json({error:'Expected JSON.'},415);
  const body = await request.json().catch(() => null);

  if (request.method === 'POST' && path === '/api/admin/jewellery') {
    const fields = productFields(body, env);
    if (!fields) return json({error:'Enter a name, collection, description and valid image address.'},400);
    const row = await env.DB.prepare(
      'INSERT INTO jewellery_catalogue (id,name,category,description,image) SELECT MAX(COALESCE(MAX(id),0),5)+1,?,?,?,? FROM jewellery_catalogue RETURNING id'
    ).bind(fields.name,fields.category,fields.description,fields.image).first();
    return json(row,201);
  }
  const match = /^\/api\/admin\/jewellery\/(\d+)$/.exec(path);
  const id = match ? Number(match[1]) : null;
  if (!Number.isSafeInteger(id) || !['PUT','DELETE'].includes(request.method)) return json({error:'Not found.'},404);

  const original = seed.find(piece => piece.id === id);
  const revision = body?.revision;
  if (!Number.isInteger(revision) || revision < 0) return json({error:'Invalid revision.'},400);
  const remove = request.method === 'DELETE';
  const fields = remove ? original : productFields(body, env);
  if (!remove && !fields) return json({error:'Enter a name, collection, description and valid image address.'},400);

  let result;
  if (revision === 0 && original) {
    const row = fields || original;
    result = await env.DB.prepare(
      'INSERT INTO jewellery_catalogue (id,name,category,description,image,deleted) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING'
    ).bind(id,row.name,row.category,row.description,row.image,Number(remove)).run();
  } else if (remove) {
    result = await env.DB.prepare(
      'UPDATE jewellery_catalogue SET deleted=1,revision=revision+1 WHERE id=? AND revision=? AND deleted=0'
    ).bind(id,revision).run();
  } else {
    result = await env.DB.prepare(
      'UPDATE jewellery_catalogue SET name=?,category=?,description=?,image=?,revision=revision+1 WHERE id=? AND revision=? AND deleted=0'
    ).bind(fields.name,fields.category,fields.description,fields.image,id,revision).run();
  }
  if (!result.meta.changes) return json({error:'This item changed. Reload the dashboard before trying again.'},409);
  return json({id});
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    try {
      if (path.startsWith('/api/admin/')) return await updateCatalogue(request,env,path);
      if (request.method !== 'GET') return new Response('Method not allowed',{status:405});
      if (path === '/admin' || path === '/admin/' || path === '/admin.html' || path === '/admin.js') {
        if (!env.isAdmin(request)) return new Response('Admin sign-in is required.',{status:403,headers:noCache});
        return serveAsset(path === '/admin' || path === '/admin/' ? '/admin.html' : path);
      }
      if (path === '/catalogue-data.js') {
        const pieces = await catalogue(env.DB).catch(error => {
          console.error('Catalogue read failed',error);
          return seed;
        });
        return new Response('window.guptaCatalogue = '+JSON.stringify(pieces).replaceAll('<','\\u003c')+';', {
          headers:{...noCache,'content-type':'text/javascript; charset=utf-8'},
        });
      }
      return serveAsset(path === '/' ? '/index.html' : path);
    } catch (error) {
      console.error(error);
      return json({error:'The catalogue request could not be completed.'},500);
    }
  }
};
