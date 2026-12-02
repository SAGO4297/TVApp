// Copies ../tv-app into public/tv so the Worker also serves the TV app at /tv/
// for testing in a desktop browser. Works on Windows, macOS and Linux.
import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const from = fileURLToPath(new URL('../../tv-app/', import.meta.url));
const to = fileURLToPath(new URL('../public/tv/', import.meta.url));
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true, filter: (src) => !/config\.xml$|\.wgt$/.test(src) });
console.log('Copied tv-app to public/tv');
