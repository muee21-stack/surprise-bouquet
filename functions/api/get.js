// Cloudflare Pages Function: GET /api/get?id=...
const ID_RE = /^[a-z0-9]{6,24}$/;
const enc = new TextEncoder();

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  });

const toHex = (bytes) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function photoToken(id, path, version) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(`${id}:${path}:${version}`));
  return toHex(d).slice(0, 12);
}

export async function onRequestGet({ request, env }) {
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!ID_RE.test(id)) return json({ error: 'Invalid id.' }, 400);

  try {
    const obj = await env.BUCKET.get(`bouquets/${id}.json`);
    if (!obj) return json({ error: 'Not found.' }, 404);

    const data = await obj.json();
    const version = Number(data.updatedAt) || 0;
    const list = (Array.isArray(data.photos) ? data.photos : []).filter(
      (p) => p && typeof p.path === 'string'
    );
    const photos = [];
    for (const p of list) {
      const t = await photoToken(id, p.path, version);
      photos.push({
        path: p.path,
        strip: !!p.strip,
        src: `/api/photo?id=${encodeURIComponent(id)}&path=${encodeURIComponent(p.path)}&v=${version}&t=${t}`,
      });
    }

    return json({ photos, sender: typeof data.sender === 'string' ? data.sender : '' });
  } catch (err) {
    console.error(err);
    return json({ error: 'Failed to load the data.' }, 500);
  }
}
