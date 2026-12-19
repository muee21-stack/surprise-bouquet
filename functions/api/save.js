// Cloudflare Pages Function: POST /api/save
// Bindings needed: BUCKET (R2), EDIT_PASSWORD (secret, admin password)

const ID_RE = /^[a-z0-9]{6,24}$/;
const DATA_PREFIX_RE = /^data:image\/(webp|jpeg|png);base64,/;
const PATH_RE = /^bouquets\/([a-z0-9]{6,24})\/[A-Za-z0-9._-]+\.(webp|jpg|png)$/;
const MAX_PHOTOS = 12;
const MAX_BYTES = 600 * 1024;
// Reject oversized bodies early, before parsing JSON (base64 is ~4/3 the raw size).
const MAX_BODY = Math.ceil(MAX_PHOTOS * MAX_BYTES * (4 / 3)) + 64 * 1024;

const enc = new TextEncoder();

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'private, no-store',
    },
  });

const toHex = (bytes) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

const randomHex = (n) => toHex(crypto.getRandomValues(new Uint8Array(n)));

const sha = async (v) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(v))));

// Constant-time comparison of two strings (both hashed first, so lengths match).
async function safeEqual(a, b) {
  return crypto.subtle.timingSafeEqual(await sha(a), await sha(b));
}

function b64ToBytes(b64) {
  const bin = atob(b64); // throws on invalid base64
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function loadExistingBouquet(bucket, id) {
  try {
    const obj = await bucket.get(`bouquets/${id}.json`);
    return obj ? await obj.json() : null;
  } catch {
    return null;
  }
}

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'POST only.' }, 405);

  const admin = env.EDIT_PASSWORD;
  if (!admin) return json({ error: 'EDIT_PASSWORD is missing.' }, 500);
  if (!env.BUCKET) return json({ error: 'BUCKET binding is missing.' }, 500);

  const len = Number(request.headers.get('content-length'));
  if (Number.isFinite(len) && len > MAX_BODY) return json({ error: 'Payload too large.' }, 413);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON.' }, 400);
  }
  const { password, id: givenId, photos, sender } = body || {};

  if (typeof password !== 'string' || password === '') {
    return json({ error: 'Wrong password.' }, 401);
  }
  if (!Array.isArray(photos) || photos.length < 1 || photos.length > MAX_PHOTOS) {
    return json({ error: `Send between 1 and ${MAX_PHOTOS} photos.` }, 400);
  }
  const hasGivenId = givenId !== undefined && givenId !== null && givenId !== '';
  if (hasGivenId && (typeof givenId !== 'string' || !ID_RE.test(givenId))) {
    return json({ error: 'Invalid id.' }, 400);
  }

  const id = hasGivenId ? givenId : randomHex(6);

  // --- Auth: admin password, or this bouquet's own edit key ---
  const isAdmin = await safeEqual(password, admin);
  const authObj = hasGivenId ? await env.BUCKET.get(`bouquets/${id}.auth`) : null;
  const storedHash = authObj ? (await authObj.text()).trim() : null;

  let allowed = isAdmin;
  if (!allowed && storedHash) {
    allowed = await safeEqual(toHex(await sha(password)), storedHash);
  }
  if (!allowed) return json({ error: 'Wrong password.' }, 401);

  // No stored key yet (new bouquet, or one made before per-bouquet keys):
  // only the admin gets here, and we issue a fresh edit key below.
  const needsNewKey = !storedHash;

  const existing = hasGivenId ? await loadExistingBouquet(env.BUCKET, id) : null;
  const existingPaths = new Set(
    (Array.isArray(existing?.photos) ? existing.photos : [])
      .map((p) => p?.path)
      .filter((p) => typeof p === 'string')
  );

  // --- Validate everything first, so a bad photo can't leave orphaned uploads ---
  const out = [];
  const toUpload = [];
  for (const p of photos) {
    if (!p || typeof p !== 'object') return json({ error: 'Invalid photo.' }, 400);

    if (typeof p.path === 'string') {
      const pm = PATH_RE.exec(p.path);
      if (!pm || pm[1] !== id || !existing
