import { AwsClient } from 'aws4fetch';
import type { Env } from './env';

/**
 * Creates a short-lived GET link to an object in R2 (S3-compatible presigned URL).
 * The TV's video player fetches the file directly from R2 with this link, including
 * the byte-range requests used for seeking, so video never flows through the Worker.
 */
export async function presignGet(env: Env, key: string, ttlSeconds: number): Promise<string> {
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
