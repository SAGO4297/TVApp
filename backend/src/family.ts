import type { Caller, Env } from './env';
import { HttpError, json, now, readJson } from './http';
import { pairCode, randomId, randomToken, sha256Hex } from './crypto';

/**
 * Family access: one shared code that friends and family enter once (or that is
 * built into the Android app), instead of confirming every TV on the admin page.
 * Each TV that joins still gets its own device token, so you can see and revoke
 * them one by one, and rotating the code stops new joins with the old one.
 */

const FAMILY_CODE_LENGTH = 8;
const MAX_FAILURES = 10;              // wrong codes allowed per IP address...
const FAILURE_WINDOW_SECONDS = 15 * 60; // ...in this window
const APK_KEY = (userId: string) => `users/${userId}/apps/tvstream.apk`;

/** Accepts "k7qp-2mxa", "K7QP 2MXA" or "K7QP2MXA". */
export function normalizeCode(code: unknown): string {
  return String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Shown as K7QP-2MXA so it is easy to read out loud. */
export function formatCode(code: string): string {
  return code.length === FAMILY_CODE_LENGTH ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

interface CodeRow {
  id: string;
  user_id: string;
  code: string;
  created_at: number;
}

async function activeCodeFor(env: Env, userId: string): Promise<CodeRow | null> {
  return env.DB.prepare(
    'SELECT id, user_id, code, created_at FROM family_codes WHERE user_id = ? AND revoked_at IS NULL',
  )
    .bind(userId)
    .first<CodeRow>();
}

function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? 'unknown';
}

async function checkThrottle(env: Env, ip: string): Promise<void> {
  const row = await env.DB.prepare('SELECT window_start, failures FROM join_attempts WHERE ip = ?')
    .bind(ip)
    .first<{ window_start: number; failures: number }>();
  if (row && row.window_start > now() - FAILURE_WINDOW_SECONDS && row.failures >= MAX_FAILURES) {
    throw new HttpError(429, 'Too many wrong codes. Wait 15 minutes and try again.');
  }
}

async function recordFailure(env: Env, ip: string): Promise<void> {
  const t = now();
  await env.DB.prepare(
    `INSERT INTO join_attempts (ip, window_start, failures) VALUES (?, ?, 1)
     ON CONFLICT (ip) DO UPDATE SET
       failures = CASE WHEN window_start > ? THEN failures + 1 ELSE 1 END,
       window_start = CASE WHEN window_start > ? THEN window_start ELSE excluded.window_start END`,
  )
    .bind(ip, t, t - FAILURE_WINDOW_SECONDS, t - FAILURE_WINDOW_SECONDS)
    .run();
}

/** Finds the active code, counting wrong guesses per IP. */
async function verifyCode(request: Request, env: Env, rawCode: unknown): Promise<CodeRow> {
  const ip = clientIp(request);
  await checkThrottle(env, ip);
  const code = normalizeCode(rawCode);
  const row = code
    ? await env.DB.prepare(
        'SELECT id, user_id, code, created_at FROM family_codes WHERE code = ? AND revoked_at IS NULL',
      )
        .bind(code)
        .first<CodeRow>()
    : null;
  if (!row) {
    await recordFailure(env, ip);
    throw new HttpError(401, 'That family code is wrong or has been changed. Ask for the new one.');
  }
  return row;
}

// ---------- TV side ----------

/** A TV joins with the family code and gets its own long-lived device token. */
export async function joinWithFamilyCode(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ code?: string; device_name?: string }>(request);
  const row = await verifyCode(request, env, body.code);

  const deviceToken = randomToken();
  const deviceId = randomId();
  const name = (body.device_name ?? '').trim().slice(0, 64) || 'Android TV';
  await env.DB.prepare(
    `INSERT INTO devices (id, user_id, name, token_hash, created_at, joined_via, family_code_id)
     VALUES (?, ?, ?, ?, ?, 'family_code', ?)`,
  )
    .bind(deviceId, row.user_id, name, await sha256Hex(deviceToken), now(), row.id)
    .run();
  return json({ status: 'paired', device_id: deviceId, device_token: deviceToken });
}

/** GET /get/<family code>: downloads the Android app. Short enough to type into the Downloader app. */
export async function downloadAndroidApp(request: Request, env: Env, rawCode: string): Promise<Response> {
  let row: CodeRow;
  try {
    row = await verifyCode(request, env, rawCode);
  } catch (err) {
    if (err instanceof HttpError) return new Response(err.message + '\n', { status: err.status });
    throw err;
  }
  const object = await env.VIDEOS.get(APK_KEY(row.user_id));
  if (!object) return new Response('The app has not been uploaded yet.\n', { status: 404 });
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': 'attachment; filename="TVStream.apk"',
      'Content-Length': String(object.size),
      'Cache-Control': 'no-store',
    },
  });
}

// ---------- admin side ----------

export async function getFamilyAccess(env: Env, caller: Caller): Promise<Response> {
  const active = await activeCodeFor(env, caller.userId);
  const apk = await env.VIDEOS.head(APK_KEY(caller.userId));
  return json({
    code: active ? formatCode(active.code) : null,
    created_at: active?.created_at ?? null,
    android_app: apk
      ? {
          size_bytes: apk.size,
          version: apk.customMetadata?.version ?? null,
          uploaded_at: Math.floor(apk.uploaded.getTime() / 1000),
        }
      : null,
  });
}

/**
 * Makes a new family code (and turns off the old one). With `revoke_devices`,
 * every TV that joined with a family code is signed out too; your paired TVs stay.
 */
export async function rotateFamilyCode(request: Request, env: Env, caller: Caller): Promise<Response> {
  const body = await readJson<{ revoke_devices?: boolean }>(request).catch(() => ({}) as { revoke_devices?: boolean });
  await revokeCodes(env, caller, !!body.revoke_devices);

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = pairCode(FAMILY_CODE_LENGTH);
    const result = await env.DB.prepare(
      'INSERT OR IGNORE INTO family_codes (id, user_id, code, created_at) VALUES (?, ?, ?, ?)',
    )
      .bind(randomId(), caller.userId, code, now())
      .run();
    if (result.meta.changes === 1) return json({ code: formatCode(code) });
  }
  throw new HttpError(503, 'Could not make a new code, try again');
}

/** Turns family access off. Already joined TVs keep working unless `revoke_devices` is set. */
export async function disableFamilyCode(request: Request, env: Env, caller: Caller): Promise<Response> {
  const body = await readJson<{ revoke_devices?: boolean }>(request).catch(() => ({}) as { revoke_devices?: boolean });
  await revokeCodes(env, caller, !!body.revoke_devices);
  return json({ ok: true });
}

async function revokeCodes(env: Env, caller: Caller, revokeDevices: boolean): Promise<void> {
  const t = now();
  const statements = [
    env.DB.prepare('UPDATE family_codes SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').bind(
      t,
      caller.userId,
    ),
  ];
  if (revokeDevices) {
    statements.push(
      env.DB.prepare(
        "UPDATE devices SET revoked_at = ? WHERE user_id = ? AND joined_via = 'family_code' AND revoked_at IS NULL",
      ).bind(t, caller.userId),
    );
  }
  await env.DB.batch(statements);
}

const MAX_APK_BYTES = 95 * 1024 * 1024; // Workers accept request bodies up to 100 MB

/** Stores the Android app so friends can download it from /get/<code>. GitHub Actions calls this after each build. */
export async function putAndroidApp(request: Request, env: Env, caller: Caller): Promise<Response> {
  const size = Number(request.headers.get('Content-Length') ?? '0');
  if (!size || size > MAX_APK_BYTES) throw new HttpError(413, 'The APK must be under 95 MB');
  if (!request.body) throw new HttpError(400, 'Send the APK file as the request body');
  const version = (request.headers.get('X-App-Version') ?? '').slice(0, 32);
  await env.VIDEOS.put(APK_KEY(caller.userId), request.body, {
    httpMetadata: { contentType: 'application/vnd.android.package-archive' },
    customMetadata: version ? { version } : undefined,
  });
  return json({ ok: true });
}
