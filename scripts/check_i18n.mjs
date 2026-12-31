// Locale completeness check: fa and en dictionaries must have exactly the same keys, non-empty values.
import fs from 'node:fs';
import path from 'node:path';
const file = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'client/src/lib/i18n.ts');
const src = fs.readFileSync(file, 'utf8');
function keys(blockName, nextMarker) {
  const start = src.indexOf(blockName);
  if (start < 0) throw new Error('missing ' + blockName);
  const end = nextMarker ? src.indexOf(nextMarker, start) : src.length;
  const body = src.slice(start, end);
  const out = new Map();
  const re = /^\s{2}([A-Za-z0-9_]+):\s*'((?:[^'\\]|\\.)*)'(?:,|\s*$)/gm;
  let m;
  while ((m = re.exec(body))) out.set(m[1], m[2]);
  return out;
}
const fa = keys('const fa: Dict = {', 'const en: Dict = {');
const en = keys('const en: Dict = {', 'export const dictionaries');
const missingEn = [...fa.keys()].filter((k) => !en.has(k));
const missingFa = [...en.keys()].filter((k) => !fa.has(k));
const emptyFa = [...fa.entries()].filter(([, v]) => !v.trim()).map(([k]) => k);
const emptyEn = [...en.entries()].filter(([, v]) => !v.trim()).map(([k]) => k);
const report = { faKeys: fa.size, enKeys: en.size, missingEn, missingFa, emptyFa, emptyEn };
console.log(JSON.stringify(report, null, 2));
if (missingEn.length || missingFa.length || emptyFa.length || emptyEn.length) {
  console.error('I18N_FAIL');
  process.exit(1);
}
console.log('I18N_OK');
