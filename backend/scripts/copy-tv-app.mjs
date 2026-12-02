// Copies ../tv-app into public/tv so the Worker also serves the TV app at /tv/
// for testing in a desktop browser. Works on Windows, macOS and Linux.
import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const from = fileURLToPath(new URL('../../tv-app/', import.meta.url));
const to = fileURLToPath(new URL('../public/tv/', import.meta.url));
rmSync(to, { recursive: true, force: true });
// Skip Tizen packaging and signing files: they belong to the .wgt, not the web copy.
const SKIP = /(?:^|[\\/])(?:config\.xml|config\.local\.js|author-signature\.xml|signature\d+\.xml|\.manifest\.tmp|\.delta\.lst|\.project|\.tproject|\.settings|\.buildResult|\.sign)$|\.wgt$/;
cpSync(from, to, { recursive: true, filter: (src) => !SKIP.test(src) });
console.log('Copied tv-app to public/tv');
