// Cloudflare Pages Function: GET /api/photo?id=...&path=...&v=...&t=...
const ID_RE = /^[a-z0-9]{6,24}$/;
const PATH_RE = /^bouquets\/([a-z0-9]{6,24})\/[A-Za-z0-9._-]+\.(webp|jpg|png)$/;
const enc = new TextEncoder();

const text = (body, status) =>
  new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'private, no-store' },
  });

const toHex = (bytes) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function photoToken(id, path, version) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(`${id}:${path}:${version}`));
  return toHex(d).slice(0, 12);
}

export async function onRequestGet({ request, env }) {
  const q = new URL(request.url).searchParams;
  const id = q.get('id') || '';
  const path = q.get('path') || '';
  const v = q.get('v') || '0';
  const t = q.get('t') || '';

  const pm = PATH_RE.exec(path);
  if (!ID_RE.test(id) || !pm || pm[1] !== id || !/^[a-f0-9]{12}$/.test(t)) {
    return text('Invalid path.', 400);
  }

  try {
    const metaObj = await env.BUCKET.get(`bouquets/${id}.json`);
    if (!metaObj) return text('Not found.', 404);

    const meta = await metaObj.json();
    const version = Number(meta.updatedAt) || 0;
    const expected = await photoToken(id, path, version);

    const listed = Array.isArray(meta.photos) && meta.photos.some((p) => p && p.path === path);
    if (
      !listed ||
      String(version) !== v ||
      !crypto.subtle.timingSafeEqual(enc.encode(t), enc.encode(expected))
    ) {
      return text('Forbidden.', 403);
    }

    const photo = await env.BUCKET.get(path);
    if (!photo) return text('Not found.', 404);

    return new Response(photo.body, {
      headers: {
        'Content-Type': photo.httpMetadata?.contentType || 'image/webp',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    console.error(err);
    return text('Failed to load the photo.', 500);
  }
}
