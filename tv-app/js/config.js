// Set this to your deployed Worker URL (no trailing slash), e.g. https://tv-stream.<you>.workers.dev
// In a desktop browser at http://localhost:8787/tv/ this is ignored: the app uses the server it came from.
// For the TV talking to `npm run dev` on your computer, use http://<your-pc-ip>:8787
window.TV_STREAM_CONFIG = {
  apiBase: 'https://tv-stream.YOUR-SUBDOMAIN.workers.dev',
  deviceName: 'Living room TV'
};
