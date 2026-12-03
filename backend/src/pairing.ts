import type { Caller, Env } from './env';
import { HttpError, json, now, readJson } from './http';
import { pairCode, randomId, randomToken, sha256Hex } from './crypto';

const CODE_TTL_SECONDS = 10 * 60;

/**
 * Step 1 (TV): ask for a pairing code. The TV shows `code` on screen and keeps
 * `poll_token` private; only the holder of poll_token can collect the device token.
 */
export async function startPairing(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ device_name?: string }>(request).catch(() => ({}) as { device_name?: string });
  const deviceName = (body.device_name ?? 'Samsung TV').slice(0, 64);
  const pollToken = randomToken();
  const t = now();

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = pairCode();
    const result = await env.DB.prepare(
      `INSERT OR IGNORE INTO pair_codes (code, poll_token_hash, device_name, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
      .bind(code, await sha256Hex(pollToken), deviceName, t + CODE_TTL_SECONDS, t)
      .run();
    if (result.meta.changes === 1) {
      const origin = new URL(request.url).origin;
      return json({
        code,
        poll_token: pollToken,
        expires_in: CODE_TTL_SECONDS,
        interval: 3,
        verify_url: `${origin}/admin/`,
      });
    }
  }
  throw new HttpError(503, 'Could not allocate a pairing code, try again');
}

/** Step 2 (you, in the admin page): confirm the code you see on the TV. */
export async function confirmPairing(request: Request, env: Env, caller: Caller): Promise<Response> {
  const { code } = await readJson<{ code?: string }>(request);
  const normalized = (code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const result = await env.DB.prepare(
    `UPDATE pair_codes SET user_id = ?, confirmed_at = ?
     WHERE code = ? AND confirmed_at IS NULL AND expires_at > ?`,
  )
    .bind(caller.userId, now(), normalized, now())
    .run();
  if (result.meta.changes !== 1) throw new HttpError(404, 'Code not found, expired or already used');
  return json({ ok: true });
}

/**
 * Step 3 (TV): poll until confirmed. On the first poll after confirmation, the
 * device is created and its long-lived token is returned exactly once.
 */
export async function pollPairing(request: Request, env: Env): Promise<Response> {
  const { poll_token } = await readJson<{ poll_token?: string }>(request);
  if (!poll_token) throw new HttpError(400, 'poll_token is required');

  const row = await env.DB.prepare(
    `SELECT code, device_name, user_id, confirmed_at, consumed_at, expires_at
     FROM pair_codes WHERE poll_token_hash = ?`,
  )
    .bind(await sha256Hex(poll_token))
    .first<{
      code: string;
      device_name: string;
      user_id: string | null;
      confirmed_at: number | null;
      consumed_at: number | null;
      expires_at: number;
    }>();

  if (!row || row.consumed_at) throw new HttpError(404, 'Unknown pairing request');
  if (!row.confirmed_at) {
    if (row.expires_at <= now()) return json({ status: 'expired' });
    return json({ status: 'pending' });
  }

  // Mark consumed first so two parallel polls cannot both receive a token.
  const claim = await env.DB.prepare(
    'UPDATE pair_codes SET consumed_at = ? WHERE code = ? AND consumed_at IS NULL',
  )
    .bind(now(), row.code)
    .run();
  if (claim.meta.changes !== 1) throw new HttpError(409, 'Already collected');

  const deviceToken = randomToken();
  const deviceId = randomId();
  await env.DB.prepare(
    `INSERT INTO devices (id, user_id, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(deviceId, row.user_id, row.device_name, await sha256Hex(deviceToken), now())
    .run();

  return json({ status: 'paired', device_id: deviceId, device_token: deviceToken });
}

export async function listDevices(env: Env, caller: Caller): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT id, name, joined_via, created_at, last_seen_at FROM devices
     WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC`,
  )
    .bind(caller.userId)
    .all();
  return json({ devices: results });
}

export async function revokeDevice(env: Env, caller: Caller, deviceId: string): Promise<Response> {
  const result = await env.DB.prepare(
    'UPDATE devices SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
  )
    .bind(now(), deviceId, caller.userId)
    .run();
  if (result.meta.changes !== 1) throw new HttpError(404, 'Device not found');
  return json({ ok: true });
}
