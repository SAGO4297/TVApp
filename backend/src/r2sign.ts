import { AwsClient } from 'aws4fetch';
import type { Env } from './env';
import { HttpError } from './http';

const SIGNING_SECRETS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'] as const;

/** Names of the secrets needed for playback links that are not set yet. */
export function missingSigningSecrets(env: Env): string[] {
  return SIGNING_SECRETS.filter((name) => !env[name]);
}

/**
 * Creates a short-lived GET link to an object in R2 (S3-compatible presigned URL).
 * The TV's video player fetches the file directly from R2 with this link, including
 * the byte-range requests used for seeking, so video never flows through the Worker.
 */
export async function presignGet(env: Env, key: string, ttlSeconds: number): Promise<string> {
  const missing = missingSigningSecrets(env);
  if (missing.length) {
    throw new HttpError(500, `Playback links need these secrets: ${missing.join(', ')}. Set each with: npx wrangler secret put <NAME>`);
  }
  const client = new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    service: 's3',
    region: 'auto',
  });
  const url = new URL(
    `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.R2_BUCKET_NAME}/${encodeKey(key)}`,
  );
  url.searchParams.set('X-Amz-Expires', String(ttlSeconds));
  const signed = await client.sign(new Request(url, { method: 'GET' }), { aws: { signQuery: true } });
  return signed.url;
}

function encodeKey(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/');
}
