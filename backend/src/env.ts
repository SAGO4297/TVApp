export interface Env {
  DB: D1Database;
  VIDEOS: R2Bucket;
  ASSETS: Fetcher;
  R2_BUCKET_NAME: string;
  PLAY_URL_TTL_SECONDS: string;
  ADMIN_TOKEN: string;
  R2_ACCOUNT_ID: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
}

/** Who is calling: a paired device, or you through the admin page. */
export interface Caller {
  userId: string;
  kind: 'device' | 'admin';
  deviceId?: string;
  /** Whose resume positions to use: 'owner' for you and your paired TVs, the device id for a family device. */
  viewerId: string;
}
