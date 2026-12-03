# TV Stream

A personal streaming app for a Samsung (Tizen) TV and Android TV / Google TV. Your videos live in your own Cloudflare R2 bucket; a tiny Cloudflare Worker keeps the library and hands the TV short-lived links; the TV app plays the files straight from R2.

```
 Admin page (phone/PC) ──upload──▶  Worker + D1  ◀──pair, browse, get link── Samsung TV (Tizen web app)
                                        │                                              ▲
                                        └── stores files ──▶  Cloudflare R2 ───streams─┘
```

| Folder | What it is |
| --- | --- |
| `backend/` | Cloudflare Worker (TypeScript): API, pairing, signed R2 links, D1 schema, and the admin page in `public/admin/` |
| `tv-app/` | Tizen web app (plain HTML/CSS/JS, no build step): pairing screen, poster grid, player |
| `android/` | Android TV app (Kotlin, Leanback, Media3), built into an APK by GitHub Actions. Setup and sharing with friends: [docs/android-tv.md](docs/android-tv.md) |
| `scripts/convert.sh` | ffmpeg wrapper that makes any video TV-friendly (MP4, H.264/HEVC, AAC) |

Architecture write-up and the reasoning behind these choices: see the project doc *Personal TV Streaming App: Architecture Recommendation*.

## 1. Deploy the backend (about 15 minutes)

You need Node 20+ and a free Cloudflare account.

```bash
cd backend
npm install
npx wrangler login

# Storage and database
npx wrangler r2 bucket create tv-stream-videos
npx wrangler d1 create tv-stream          # copy the printed database_id into wrangler.toml
npm run db:migrate:remote
```

Create an R2 API token so the Worker can sign playback links: Cloudflare dashboard → R2 → **Manage R2 API Tokens** → *Create API token*, permission **Object Read only**, scoped to the `tv-stream-videos` bucket. Then set the secrets:

```bash
npx wrangler secret put ADMIN_TOKEN            # any long random string, e.g. from: openssl rand -base64 32
npx wrangler secret put R2_ACCOUNT_ID          # shown on the R2 overview page
npx wrangler secret put R2_ACCESS_KEY_ID
npx wrangler secret put R2_SECRET_ACCESS_KEY
npm run deploy                                 # prints https://tv-stream.<you>.workers.dev
```

Open `https://tv-stream.<you>.workers.dev/admin/`, sign in with your `ADMIN_TOKEN`, and upload a video.

Recommended: in the R2 bucket settings add a lifecycle rule *Abort incomplete multipart uploads after 1 day*, so failed uploads do not keep using storage.

### Run locally

```bash
cp .dev.vars.example .dev.vars   # fill in values
npm run db:migrate:local
npm run dev                      # http://localhost:8787/admin/
npm test && npm run typecheck
```

Then open **http://localhost:8787/tv/** in Chrome: that is the TV app, served by the same backend (no config needed). Pair it by entering the code it shows on the admin page at http://localhost:8787/admin/.

Locally, uploads go to a simulated bucket, so signed links will not play. Use the deployed Worker to test playback.

## 2. Install the app on the TV

1. Create `tv-app/js/config.local.js` with your Worker URL (this file is ignored by git, so pulls never conflict):

   ```js
   window.TV_STREAM_CONFIG.apiBase = 'https://tv-stream.<you>.workers.dev';
   ```
2. Install [Tizen Studio](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html) with the **TV extensions** and **Samsung Certificate Extension** (Package Manager → Extension SDK).
3. On the TV: open **Apps**, press `1 2 3 4 5` on the remote, turn **Developer mode** on, enter your computer's IP address, and restart the TV.
4. In Tizen Studio: **Device Manager** → *Remote Device Manager* → add the TV's IP and connect. (CLI: `sdb connect <tv-ip>`.)
5. **Certificate Manager** → new *Samsung* certificate profile (TV), sign in with a Samsung account. It picks up the connected TV's DUID automatically.
6. Build and install with the Tizen CLI (in `tizen-studio/tools/ide/bin`):

   ```bash
   cd tv-app
   tizen package -t wgt -s <your-certificate-profile> -- .
   sdb devices                                   # note the TV's device name
   tizen install -n TVStream.wgt -t <device-name>
   ```

   Prefer the IDE? Create a new TV *Basic Project* (web app) in Tizen Studio, replace its files with the contents of `tv-app/`, then right-click the project → **Run As → Tizen Web Application**.

The app shows a 6-letter code. On your phone, open the admin page, enter the code under **Pair a TV**, and the TV opens your library.

You can also try the TV app in a desktop browser (see *Run locally*): use the arrow keys, Enter, and Esc (back).

### Remote controls

| Key | Library | Player |
| --- | --- | --- |
| Arrows | Move | ◀ ▶ seek 10 s, ▲ ▼ seek 1 min |
| OK / Play | Play (resumes where you stopped) | Play / pause |
| Back | Exit app | Back to library (position saved) |

## 3. Android TV app and sharing with friends and family

Friends install the Android TV app from a short link and watch without any pairing step: turn on
**Family access** on the admin page and the shared code is built into the app. Each TV still
shows up on the admin page, where you can remove it or change the code.
Step-by-step for Windows: **[docs/android-tv.md](docs/android-tv.md)**.

## 4. Preparing videos

Samsung TVs play MP4 with H.264 or HEVC video and AAC or AC3 audio. They do **not** play DTS audio. Convert anything else once before uploading:

```bash
scripts/convert.sh "Movie (2010).mkv"     # writes "Movie (2010).tv.mp4"
```

When the source is already H.264/HEVC, only the audio is converted, which takes seconds.

## Security notes

- The TV holds a device token (stored hashed in D1). Revoke it any time from the admin page.
- The family code lets any TV join without your confirmation, so treat it like a Wi-Fi password: share it only with people you trust, and press **New code** if it leaks. Wrong codes are limited to 10 per 15 minutes per IP address.
- Playback links expire after 6 hours (`PLAY_URL_TTL_SECONDS`); the TV fetches a fresh one if a link expires mid-movie.
- The admin page uses one shared `ADMIN_TOKEN`. For stronger protection, put `/admin/*` and `/api/admin/*` behind **Cloudflare Access** (free for up to 50 users) so you sign in with Google or GitHub.

## Roadmap

The schema already carries a `user_id` on every row and a `source` column on titles, so these can be added without restructuring:

- **Google Drive import**: a service account reads a shared "Movies" folder and copies new files into R2.
- **Multiple users**: user accounts in D1, Cloudflare Access identities mapped to users.
- **Adaptive streaming (HLS)**: convert to several quality levels at upload; the TV plays HLS natively.
- **Subtitles, metadata and AI extras**: auto-fetched posters and descriptions, Whisper-generated subtitles, natural-language search.
