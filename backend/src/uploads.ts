import type { Caller, Env } from './env';
import { HttpError, json, now, readJson } from './http';
import { randomId } from './crypto';

/**
 * Uploads go browser -> Worker -> R2 in parts, using R2's multipart API through the
 * bucket binding. This avoids bucket CORS setup and S3 write keys in the browser.
 * Each part must fit in one Worker request (100 MB on the free plan), so 50 MiB parts.
 */
export const PART_SIZE = 50 * 1024 * 1024;
const MAX_PARTS = 10_000;

const VIDEO_TYPES: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/x-matroska': 'mkv',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

export function extensionFor(filename: string, contentType: string): string {
  const fromType = VIDEO_TYPES[contentType];
  if (fromType) return fromType;
  const fromName = /\.([a-z0-9]{2,5})$/i.exec(filename)?.[1]?.toLowerCase();
  if (fromName && Object.values(VIDEO_TYPES).includes(fromName)) return fromName;
  throw new HttpError(415, 'Upload an MP4, MKV, WebM or MOV file (MP4 is recommended, see scripts/convert.sh)');
}

export async function createUpload(request: Request, env: Env, caller: Caller): Promise<Response> {
  const body = await readJson<{
    filename?: string;
    content_type?: string;
    size_bytes?: number;
    title?: string;
    year?: number;
    description?: string;
  }>(request);
  const filename = body.filename ?? '';
  const contentType = body.content_type || 'video/mp4';
  const size = body.size_bytes ?? 0;
  if (!filename || size <= 0) throw new HttpError(400, 'filename and size_bytes are required');
  if (Math.ceil(size / PART_SIZE) > MAX_PARTS) throw new HttpError(413, 'File too large');

  const ext = extensionFor(filename, contentType);
  const titleId = randomId();
  const key = `users/${caller.userId}/videos/${titleId}.${ext}`;
  const upload = await env.VIDEOS.createMultipartUpload(key, { httpMetadata: { contentType } });

  const title = body.title?.trim() || filename.replace(/\.[^.]+$/, '').replace(/[._]+/g, ' ');
  await env.DB.prepare(
    `INSERT INTO titles (id, user_id, title, year, description, object_key, content_type, size_bytes,
                         status, upload_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'uploading', ?, ?)`,
  )
    .bind(titleId, caller.userId, title, body.year ?? null, body.description ?? null, key, contentType, size,
      upload.uploadId, now())
    .run();

  return json({ title_id: titleId, part_size: PART_SIZE, part_count: Math.ceil(size / PART_SIZE) }, 201);
}

async function uploadingTitle(env: Env, caller: Caller, titleId: string) {
  const row = await env.DB.prepare(
    "SELECT object_key, upload_id FROM titles WHERE id = ? AND user_id = ? AND status = 'uploading'",
  )
    .bind(titleId, caller.userId)
    .first<{ object_key: string; upload_id: string }>();
  if (!row) throw new HttpError(404, 'No upload in progress for this title');
  return env.VIDEOS.resumeMultipartUpload(row.object_key, row.upload_id);
}

export async function uploadPart(
  request: Request,
  env: Env,
  caller: Caller,
  titleId: string,
  partNumber: number,
): Promise<Response> {
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PARTS) {
    throw new HttpError(400, 'Invalid part number');
  }
  if (!request.body) throw new HttpError(400, 'Empty part');
  const upload = await uploadingTitle(env, caller, titleId);
  const part = await upload.uploadPart(partNumber, request.body);
  return json({ part_number: part.partNumber, etag: part.etag });
}

export async function completeUpload(request: Request, env: Env, caller: Caller, titleId: string): Promise<Response> {
  const { parts } = await readJson<{ parts?: { part_number: number; etag: string }[] }>(request);
  if (!parts?.length) throw new HttpError(400, 'parts are required');
  const upload = await uploadingTitle(env, caller, titleId);
  const object = await upload.complete(
    [...parts].sort((a, b) => a.part_number - b.part_number).map((p) => ({ partNumber: p.part_number, etag: p.etag })),
  );
  await env.DB.prepare(
    "UPDATE titles SET status = 'ready', upload_id = NULL, size_bytes = ? WHERE id = ?",
  )
    .bind(object.size, titleId)
    .run();
  return json({ ok: true, size_bytes: object.size });
}
