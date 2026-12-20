// /out/<jq>/<셸>/<id>.{out,err,code} → /out/ref.json { jq: { 셸: { id: {out, err, code} } } }, 그리고 폴더는 지운다
import fs from 'node:fs';
const ref = {};
for (const jq of ['jq-1.7', 'jq-1.8']) {
	ref[jq] = {};
	for (const sh of fs.readdirSync(`/out/${jq}`).sort()) {
		ref[jq][sh] = {};
		const ids = [...new Set(fs.readdirSync(`/out/${jq}/${sh}`).map((f) => f.replace(/\.(out|err|code)$/, '')))].sort();
		for (const id of ids) {
			const r = (e) => fs.readFileSync(`/out/${jq}/${sh}/${id}.${e}`, 'utf8');
			ref[jq][sh][id] = { out: r('out'), err: r('err'), code: Number(r('code')) };
		}
	}
	fs.rmSync(`/out/${jq}`, { recursive: true });
}
fs.writeFileSync('/out/ref.json', JSON.stringify(ref, null, 1) + '\n');
