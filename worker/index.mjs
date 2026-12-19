import { video } from './video.mjs';
import { DurableObject } from 'cloudflare:workers';
import { valid, unknown } from './status.mjs';

// keep only the latest sample
export class BotStatus extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS status (id INTEGER PRIMARY KEY, stamp TEXT, payload TEXT)');
  }

  update(sample) {
    this.sql.exec(
      'INSERT INTO status (id, stamp, payload) VALUES (1, ?, ?) ' +
      'ON CONFLICT(id) DO UPDATE SET stamp=excluded.stamp,payload=excluded.payload WHERE excluded.stamp>status.stamp',
      sample.updated, JSON.stringify(sample)
    );
  }

  latest() {
    const [row] = this.sql.exec('SELECT payload FROM status WHERE id=1').toArray();
    return row ? JSON.parse(row.payload) : null;
  }
}

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const reply = status => new Response(null, { status, headers });
function authorized(request, key) {
  if (!key) return false;
  const encoder = new TextEncoder();
  const expected = encoder.encode('Bearer ' + key);
  const actual = encoder.encode(request.headers.get('Authorization') ?? '');
  return actual.length === expected.length && crypto.subtle.timingSafeEqual(actual, expected);
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/media/') && path.endsWith('.mp4')) return video(request, env.ASSETS);
    if (path === '/internal/status') {
      if (request.method !== 'PUT') return reply(405);
      if (!authorized(request, env.STATUS_TOKEN)) return reply(401);
      const size = Number(request.headers.get('content-length'));
      if (size <= 0 || size > 512) return reply(413);
      const sample = await request.json().catch(() => null);
      if (!valid(sample, Date.now())) return reply(400);
      await env.STATUS.getByName('current').update(sample);
      return reply(204);
    }
    if (path === '/stats.json') {
      if (request.method !== 'GET' && request.method !== 'HEAD') return reply(405);
      const sample = await env.STATUS.getByName('current').latest().catch(() => null);
      const response = Response.json(valid(sample, Date.now()) ? sample : unknown, { headers });
      return request.method === 'HEAD' ? new Response(null, response) : response;
    }
    return env.ASSETS.fetch(request);
  },
};
