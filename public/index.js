// Worker entry: routes /api/* to the handlers, everything else is served from ./public
import { onRequest as save } from '../functions/api/save.js';
import { onRequestGet as get } from '../functions/api/get.js';
import { onRequestGet as photo } from '../functions/api/photo.js';

const notAllowed = () =>
  new Response(JSON.stringify({ error: 'Method not allowed.' }), {
    status: 405,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  });

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    const args = { request, env, waitUntil: ctx.waitUntil.bind(ctx) };
    const isRead = request.method === 'GET' || request.method === 'HEAD';

    if (pathname === '/api/save') return save(args);
    if (pathname === '/api/get') return isRead ? get(args) : notAllowed();
    if (pathname === '/api/photo') return isRead ? photo(args) : notAllowed();
    if (pathname.startsWith('/api/')) return new Response('Not found.', { status: 404 });

    return env.ASSETS.fetch(request);
  },
};
