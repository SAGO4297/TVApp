import type { Caller, Env } from './env';
import { HttpError, now } from './http';
import { safeEqual, sha256Hex } from './crypto';

function bearer(request: Request): string | null {
  const header = request.headers.get('Authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : null;
}

/**
 * Admin access. Single user for now: the admin token belongs to 'owner'.
 * Upgrade path: put /admin and /api/admin behind Cloudflare Access (SSO) and map the
 * Access identity to a users row.
 */
export function requireAdmin(request: Request, env: Env): Caller {
  const token = bearer(request);
  if (!env.ADMIN_TOKEN || !token || !safeEqual(token, env.ADMIN_TOKEN)) {
    throw new HttpError(401, 'Admin token missing or wrong');
  }
  return { userId: 'owner', kind: 'admin', viewerId: 'owner' };
}

/** A paired device, or the admin (handy for testing the TV endpoints from a browser). */
export async function requireCaller(request: Request, env: Env): Promise<Caller> {
  const token = bearer(request);
  if (!token) throw new HttpError(401, 'Not paired');
  if (env.ADMIN_TOKEN && safeEqual(token, env.ADMIN_TOKEN)) return { userId: 'owner', kind: 'admin', viewerId: 'owner' };

  const device = await env.DB.prepare(
    'SELECT id, user_id, joined_via FROM devices WHERE token_hash = ? AND revoked_at IS NULL',
  )
    .bind(await sha256Hex(token))
    .first<{ id: string; user_id: string; joined_via: string }>();
  if (!device) throw new HttpError(401, 'Device not paired or revoked');

  await env.DB.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').bind(now(), device.id).run();
  const viewerId = device.joined_via === 'family_code' ? device.id : 'owner';
  return { userId: device.user_id, kind: 'device', deviceId: device.id, viewerId };
}
