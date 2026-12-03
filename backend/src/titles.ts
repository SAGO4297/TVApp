import type { Caller, Env } from './env';
import { HttpError, json, now, readJson } from './http';
import { presignGet } from './r2sign';

const POSTER_URL_TTL_SECONDS = 24 * 60 * 60;

interface TitleRow {
  id: string;
  title: string;
  year: number | null;
  description: string | null;
  object_key: string;
  poster_key: string | null;
  content_type: string;
  size_bytes: number | null;
  duration_seconds: number | null;
  status: string;
  created_at: number;
  position_seconds: number | null;
}

export async function listTitles(env: Env, caller: Caller): Promise<Response> {
  // Devices only see finished uploads; the admin page also sees in-progress ones.
  const statusFilter = caller.kind === 'admin' ? '' : "AND t.status = 'ready'";
  const { results } = await env.DB.prepare(
    `SELECT t.id, t.title, t.year, t.description, t.object_key, t.poster_key, t.content_type,
            t.size_bytes, t.duration_seconds, t.status, t.created_at, p.position_seconds
     FROM titles t
     LEFT JOIN playback_progress p ON p.title_id = t.id AND p.user_id = t.user_id AND p.viewer_id = ?
     WHERE t.user_id = ? ${statusFilter}
     ORDER BY t.created_at DESC`,
  )
    .bind(caller.viewerId, caller.userId)
    .all<TitleRow>();

  const titles = await Promise.all(
    results.map(async (t) => ({
      id: t.id,
      title: t.title,
      year: t.year,
      description: t.description,
      status: t.status,
      size_bytes: t.size_bytes,
      duration_seconds: t.duration_seconds,
      resume_at: t.position_seconds ?? 0,
      // A poster problem must never hide the whole library.
      poster_url: t.poster_key
        ? await presignGet(env, t.poster_key, POSTER_URL_TTL_SECONDS).catch((err) => {
            console.error('poster link failed', err);
            return null;
          })
        : null,
      created_at: t.created_at,
    })),
  );
  return json({ titles });
}

/** Hands the TV a short-lived direct link to the video file in R2. */
export async function playTitle(env: Env, caller: Caller, titleId: string): Promise<Response> {
  const row = await env.DB.prepare(
    `SELECT t.object_key, t.content_type, p.position_seconds
     FROM titles t
     LEFT JOIN playback_progress p ON p.title_id = t.id AND p.user_id = t.user_id AND p.viewer_id = ?
     WHERE t.id = ? AND t.user_id = ? AND t.status = 'ready'`,
  )
    .bind(caller.viewerId, titleId, caller.userId)
    .first<{ object_key: string; content_type: string; position_seconds: number | null }>();
  if (!row) throw new HttpError(404, 'Title not found');

  const ttl = Number(env.PLAY_URL_TTL_SECONDS) || 21600;
  return json({
    url: await presignGet(env, row.object_key, ttl),
    content_type: row.content_type,
    expires_at: now() + ttl,
    resume_at: row.position_seconds ?? 0,
  });
}

export async function saveProgress(request: Request, env: Env, caller: Caller, titleId: string): Promise<Response> {
  const { position_seconds, duration_seconds } = await readJson<{
    position_seconds?: number;
    duration_seconds?: number;
  }>(request);
  if (typeof position_seconds !== 'number' || position_seconds < 0) {
    throw new HttpError(400, 'position_seconds must be a non-negative number');
  }
  const exists = await env.DB.prepare('SELECT 1 FROM titles WHERE id = ? AND user_id = ?')
    .bind(titleId, caller.userId)
    .first();
  if (!exists) throw new HttpError(404, 'Title not found');

  const duration = typeof duration_seconds === 'number' ? Math.round(duration_seconds) : null;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO playback_progress (user_id, viewer_id, title_id, position_seconds, duration_seconds, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, viewer_id, title_id) DO UPDATE SET
         position_seconds = excluded.position_seconds,
         duration_seconds = excluded.duration_seconds,
         updated_at = excluded.updated_at`,
    ).bind(caller.userId, caller.viewerId, titleId, Math.round(position_seconds), duration, now()),
    // Learn the duration from the player the first time it is known.
    env.DB.prepare(
      'UPDATE titles SET duration_seconds = COALESCE(duration_seconds, ?) WHERE id = ? AND user_id = ?',
    ).bind(duration, titleId, caller.userId),
  ]);
  return json({ ok: true });
}

export async function updateTitle(request: Request, env: Env, caller: Caller, titleId: string): Promise<Response> {
  const body = await readJson<{ title?: string; year?: number | null; description?: string | null }>(request);
  const result = await env.DB.prepare(
    `UPDATE titles SET
       title = COALESCE(?, title),
       year = CASE WHEN ? THEN ? ELSE year END,
       description = CASE WHEN ? THEN ? ELSE description END
     WHERE id = ? AND user_id = ?`,
  )
    .bind(
      body.title?.trim() || null,
      'year' in body ? 1 : 0,
      body.year ?? null,
      'description' in body ? 1 : 0,
      body.description ?? null,
      titleId,
      caller.userId,
    )
    .run();
  if (result.meta.changes !== 1) throw new HttpError(404, 'Title not found');
  return json({ ok: true });
}

export async function deleteTitle(env: Env, caller: Caller, titleId: string): Promise<Response> {
  const row = await env.DB.prepare(
    'SELECT object_key, poster_key, upload_id, status FROM titles WHERE id = ? AND user_id = ?',
  )
    .bind(titleId, caller.userId)
    .first<{ object_key: string; poster_key: string | null; upload_id: string | null; status: string }>();
  if (!row) throw new HttpError(404, 'Title not found');

  if (row.status === 'uploading' && row.upload_id) {
    await env.VIDEOS.resumeMultipartUpload(row.object_key, row.upload_id).abort().catch(() => undefined);
  }
  await env.VIDEOS.delete([row.object_key, ...(row.poster_key ? [row.poster_key] : [])]);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM playback_progress WHERE title_id = ?').bind(titleId),
    env.DB.prepare('DELETE FROM titles WHERE id = ?').bind(titleId),
  ]);
  return json({ ok: true });
}

const POSTER_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_POSTER_BYTES = 5 * 1024 * 1024;

export async function putPoster(request: Request, env: Env, caller: Caller, titleId: string): Promise<Response> {
  const contentType = (request.headers.get('Content-Type') ?? '').split(';')[0].trim();
  const ext = POSTER_TYPES[contentType];
  if (!ext) throw new HttpError(415, 'Poster must be JPEG, PNG or WebP');
  const size = Number(request.headers.get('Content-Length') ?? '0');
  if (!size || size > MAX_POSTER_BYTES) throw new HttpError(413, 'Poster must be under 5 MB');

  const row = await env.DB.prepare('SELECT poster_key FROM titles WHERE id = ? AND user_id = ?')
    .bind(titleId, caller.userId)
    .first<{ poster_key: string | null }>();
  if (!row) throw new HttpError(404, 'Title not found');

  const key = `users/${caller.userId}/posters/${titleId}.${ext}`;
  await env.VIDEOS.put(key, request.body, { httpMetadata: { contentType } });
  if (row.poster_key && row.poster_key !== key) await env.VIDEOS.delete(row.poster_key);
  await env.DB.prepare('UPDATE titles SET poster_key = ? WHERE id = ?').bind(key, titleId).run();
  return json({ ok: true });
}
