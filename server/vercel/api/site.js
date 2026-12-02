// Struq Brand Audit engine on Vercel: the same code as the Cloudflare Worker (lib/engine.js).
import engine from '../lib/engine.js';
const run = (request) => engine.fetch(request, process.env, {});
export const GET = run;
export const POST = run;
export const OPTIONS = run;
