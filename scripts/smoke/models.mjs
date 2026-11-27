// Owner-run: GET /models. No completion call.
import { ALIASES, call, fail } from './common.mjs';

const response = await call('/models', { method: 'GET' });
if (!response.ok) fail(`/models returned HTTP ${response.status}.`);
const body = await response.json().catch(() => null);
if (!Array.isArray(body?.data)) fail('/models response had an unexpected shape.');

const ids = body.data.map((model) => String(model?.id ?? '')).filter((id) => /^[\w.:/-]{1,100}$/.test(id));
console.log(`models visible to this key: ${ids.length}`);
for (const id of ids.filter((value) => /claude|haiku|sonnet/i.test(value))) console.log(`  ${id}`);
for (const alias of Object.values(ALIASES)) console.log(`${alias}: ${ids.includes(alias) ? 'present' : 'MISSING'}`);
process.exit(Object.values(ALIASES).every((alias) => ids.includes(alias)) ? 0 : 1);
