import type { Env } from './env';
import { CORS_HEADERS, HttpError, json } from './http';
import { requireAdmin, requireCaller } from './auth';
import { confirmPairing, listDevices, pollPairing, revokeDevice, startPairing } from './pairing';
import { deleteTitle, listTitles, playTitle, putPoster, saveProgress, updateTitle } from './titles';
import { completeUpload, createUpload, uploadPart } from './uploads';
import { missingSigningSecrets } from './r2sign';
import {
  disableFamilyCode,
  downloadAndroidApp,
  getFamilyAccess,
  joinWithFamilyCode,
  putAndroidApp,
  rotateFamilyCode,
} from './family';

type Handler = (request: Request, env: Env, params: Record<string, string>) => Promise<Response>;

const routes: [method: string, pattern: string, handler: Handler][] = [
  ['GET', '/api/health', async () => json({ ok: true })],

  // Pairing (TV side needs no auth; the poll token proves it started the request)
  ['POST', '/api/pair/start', (req, env) => startPairing(req, env)],
  ['POST', '/api/pair/poll', (req, env) => pollPairing(req, env)],
  // Family access: join with the shared family code, no confirmation step
  ['POST', '/api/join', (req, env) => joinWithFamilyCode(req, env)],

  // TV / any paired client
  ['GET', '/api/titles', async (req, env) => listTitles(env, await requireCaller(req, env))],
  ['GET', '/api/titles/:id/play', async (req, env, p) => playTitle(env, await requireCaller(req, env), p.id)],
  ['PUT', '/api/titles/:id/progress', async (req, env, p) => saveProgress(req, env, await requireCaller(req, env), p.id)],

  // Admin page
  ['GET', '/api/admin/status', async (req, env) => {
    requireAdmin(req, env);
    const tables = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'titles'").first();
    return json({ database_ready: !!tables, missing_secrets: missingSigningSecrets(env) });
  }],
  ['POST', '/api/admin/pair/confirm', (req, env) => confirmPairing(req, env, requireAdmin(req, env))],
  ['GET', '/api/admin/devices', async (req, env) => listDevices(env, requireAdmin(req, env))],
  ['DELETE', '/api/admin/devices/:id', async (req, env, p) => revokeDevice(env, requireAdmin(req, env), p.id)],
  ['GET', '/api/admin/family', async (req, env) => getFamilyAccess(env, requireAdmin(req, env))],
  ['POST', '/api/admin/family/rotate', (req, env) => rotateFamilyCode(req, env, requireAdmin(req, env))],
  ['POST', '/api/admin/family/disable', (req, env) => disableFamilyCode(req, env, requireAdmin(req, env))],
  ['PUT', '/api/admin/android-app', (req, env) => putAndroidApp(req, env, requireAdmin(req, env))],
  ['POST', '/api/admin/uploads', (req, env) => createUpload(req, env, requireAdmin(req, env))],
  ['PUT', '/api/admin/uploads/:id/parts/:n', (req, env, p) => uploadPart(req, env, requireAdmin(req, env), p.id, Number(p.n))],
  ['POST', '/api/admin/uploads/:id/complete', (req, env, p) => completeUpload(req, env, requireAdmin(req, env), p.id)],
  ['PUT', '/api/admin/titles/:id', (req, env, p) => updateTitle(req, env, requireAdmin(req, env), p.id)],
  ['PUT', '/api/admin/titles/:id/poster', (req, env, p) => putPoster(req, env, requireAdmin(req, env), p.id)],
  ['DELETE', '/api/admin/titles/:id', async (req, env, p) => deleteTitle(env, requireAdmin(req, env), p.id)],
];

export function matchRoute(method: string, path: string) {
  const segments = path.split('/').filter(Boolean);
  for (const [m, pattern, handler] of routes) {
    if (m !== method) continue;
    const parts = pattern.split('/').filter(Boolean);
    if (parts.length !== segments.length) continue;
    const params: Record<string, string> = {};
    const ok = parts.every((part, i) => {
      if (part.startsWith(':')) {
        params[part.slice(1)] = decodeURIComponent(segments[i]);
        return true;
      }
      return part === segments[i];
    });
    if (ok) return { handler, params };
  }
  return null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (!url.pathname.startsWith('/api/')) {
      if (url.pathname === '/') return Response.redirect(`${url.origin}/admin/`, 302);
      // Android app download for friends: /get/<family code>
      const download = /^\/get\/([^/]+)\/?$/.exec(url.pathname);
      if (download && request.method === 'GET') {
        try {
          return await downloadAndroidApp(request, env, decodeURIComponent(download[1]));
        } catch (err) {
          console.error(err);
          return new Response('Download failed, try again later.\n', { status: 500 });
        }
      }
      return env.ASSETS.fetch(request);
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });

    const match = matchRoute(request.method, url.pathname);
    if (!match) return json({ error: 'Not found' }, 404);
    try {
      return await match.handler(request, env, match.params);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      // Personal app: show the real reason, it makes setup problems easy to fix.
      const reason = err instanceof Error ? err.message : String(err);
      const hint = /no such table/i.test(reason) ? ' (run: npm run db:migrate:remote)' : '';
      return json({ error: `Internal error: ${reason}${hint}` }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
