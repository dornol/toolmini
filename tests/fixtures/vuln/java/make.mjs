// /vuln 의 Java 버전 비교 정답: OSV 서버가 Bitnami java 의 각 버전에 걸린다고 돌려주는 취약점 id (answers.json) 와,
// 그 기록의 java 범위만 남긴 것 (records.json). 시험은 우리 비교(bitnamiCmp·fixFor)가 서버와 같은 것을 고르는지 본다.
// Java 8 은 Bitnami 자료에 8.0.N 과 1.8.N 두 표기가 섞여 있어 둘 다 묻는다. 21.0.13.1 처럼 네 자리는 서버가 SEMVER 로 못 읽어 묻지 않는다
// 사용: node tests/fixtures/vuln/java/make.mjs
import fs from 'node:fs';
const VERSIONS = ['8.0.392', '1.8.392', '8.0.514', '1.8.514', '11.0.20', '11.0.33', '17.0.9', '17.0.21', '21.0.2', '21.0.5', '21.0.13', '25.0.1', '25.0.5'];
const answers = {};
const records = new Map();
for (const version of VERSIONS) {
	const ids = [];
	let token;
	do {
		const r = await (await fetch('https://api.osv.dev/v1/query', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ package: { ecosystem: 'Bitnami', name: 'java' }, version, ...(token ? { page_token: token } : {}) }) })).json();
		for (const v of r.vulns ?? []) {
			ids.push(v.id);
			records.set(v.id, { id: v.id, aliases: v.aliases ?? [], affected: v.affected.filter((a) => a.package.ecosystem === 'Bitnami' && a.package.name === 'java').map((a) => ({ package: { ecosystem: 'Bitnami', name: 'java' }, ranges: a.ranges, ...(a.versions?.length ? { versions: a.versions } : {}) })) });
		}
		token = r.next_page_token;
	} while (token);
	answers[version] = ids.sort();
}
const dir = new URL('./', import.meta.url);
fs.writeFileSync(new URL('answers.json', dir), JSON.stringify({ fetched: new Date().toISOString().slice(0, 10), answers }, null, '\t') + '\n');
fs.writeFileSync(new URL('records.json', dir), JSON.stringify([...records.values()].sort((a, b) => a.id.localeCompare(b.id))) + '\n');
