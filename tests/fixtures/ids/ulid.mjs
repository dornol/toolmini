// ULID 참조 구현(npm ulid) 의 decodeTime 으로 ref-python.json 의 ULID (와 /w/ours.txt 의 ULID) 시각을 /out/ref-ulidjs.json 에
import fs from 'node:fs';
const { decodeTime, isValid } = await import('/u/node_modules/ulid/dist/node/index.js').catch(() => import('/u/node_modules/ulid/dist/index.esm.js'));
const ref = JSON.parse(fs.readFileSync('/out/ref-python.json', 'utf8'));
const ids = ref.ulid.map((x) => x.ulid);
if (fs.existsSync('/w/ours.txt')) ids.push(...fs.readFileSync('/w/ours.txt', 'utf8').split(/\s+/).filter((s) => s.length === 26));
const out = Object.fromEntries(ids.map((s) => [s, { valid: isValid(s), timeMs: decodeTime(s) }]));
fs.writeFileSync('/out/ref-ulidjs.json', JSON.stringify(out, null, 1) + '\n');
console.log('ulid ' + JSON.parse(fs.readFileSync('/u/node_modules/ulid/package.json', 'utf8')).version);
