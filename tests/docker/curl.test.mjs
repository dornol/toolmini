import { it } from 'vitest';
// curl.ts 가 만든 코드를 실제로 돌려(Node 22 fetch·Python requests·JDK 21 HttpClient·Spring 6.2·7.0 RestClient)
// capture.py 가 받은 요청이 curl 8.17 이 보낸 것과 같은지 본다. 하는 일은 tests/fixtures/curl/run.sh
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as C from '../../src/lib/curl.ts';
import { writeGen, CASES } from '../fixtures/curl/gen.mjs';
import { norm, byCase } from '../fixtures/curl/compare.mjs';

const FX = new URL('../fixtures/curl/', import.meta.url).pathname;
const RUNNERS = ['fetch', 'python', 'java', 'spring6', 'spring7'];

// 라이브러리 때문에 피할 수 없는 차이 (서버가 읽는 값은 같거나, 생성 코드에 주석으로 알림): runner → 사례 → 다른 항목
const KNOWN = {
	// FormData 는 Blob 값에 filename="blob" 을 붙인다
	fetch: { 'form-file-type-name': ['parts'] },
	// JDK HttpClient 는 302·303 으로 GET 이 될 때 본문은 버리지만 Content-Type 헤더는 남긴다
	java: { 'redirect-follow-post-302': ['headers'], 'redirect-follow-post-303': ['headers'] },
	// Spring: 글 값 part 에 text/plain;charset=UTF-8, -T 파일에 확장자로 짐작한 Content-Type 을 붙이고, 리다이렉트는 JDK HttpClient 와 같음
	spring: {
		'form-text': ['parts'],
		'form-string': ['parts'],
		'form-quoted': ['parts'],
		'form-korean': ['parts'],
		'upload-T': ['headers'],
		'redirect-follow-post-302': ['headers'],
		'redirect-follow-post-303': ['headers']
	}
};

it('curl 이 보낸 요청을 다시 받아 저장한 것과 같고, 생성 코드 5가지가 같은 요청을 보낸다', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-curl-'));
	const gen = path.join(tmp, 'gen');
	const out = path.join(tmp, 'out');
	fs.mkdirSync(out);
	writeGen(gen);
	execFileSync('sh', [FX + 'run.sh', out, gen], { stdio: 'ignore' });
	// multipart 경계는 매번 다르므로 비교용으로 고친 뒤 (User-Agent·Accept-Encoding 은 curl 버전·빌드에 따라 다름)
	const load = (f) => JSON.parse(fs.readFileSync(f, 'utf8')).map((x) => ({ case: x.case, ...norm(x, new Set(['accept'])) }));
	assert.deepEqual(load(path.join(out, 'curl.json')), load(FX + 'curl.json'));
	const ref = byCase(JSON.parse(fs.readFileSync(path.join(out, 'curl.json'), 'utf8')));
	const problems = [];
	for (const runner of RUNNERS) {
		const got = byCase(JSON.parse(fs.readFileSync(path.join(out, runner + '.json'), 'utf8')));
		const known = KNOWN[runner.replace(/\d$/, '')] ?? {};
		for (const c of CASES) {
			// --compressed 의 Accept-Encoding 값은 클라이언트마다 다르다 (curl 은 br·zstd 까지, HttpClient 는 압축을 풀지 못해 뺌)
			const explicit = new Set(C.parseCurl(c.cmd.replace('--compressed', '')).headers.map(([k]) => k.toLowerCase()));
			const a = (ref[c.id] ?? []).map((x) => norm(x, explicit));
			const b = (got[c.id] ?? []).map((x) => norm(x, explicit));
			if (a.length !== b.length) {
				problems.push(`${runner} ${c.id}: 요청 ${a.length}개 / ${b.length}개`);
				continue;
			}
			a.forEach((x, i) => {
				for (const k of ['method', 'target', 'headers', 'body', 'parts']) {
					if (JSON.stringify(x[k]) === JSON.stringify(b[i][k])) continue;
					if (known[c.id]?.includes(k)) continue;
					problems.push(`${runner} ${c.id} [${i}] ${k}: curl ${JSON.stringify(x[k])} / ${JSON.stringify(b[i][k])}`);
				}
			});
		}
		// 알려진 차이가 고쳐졌으면 목록에서 지우라고 알린다
		for (const [id, keys] of Object.entries(known)) {
			const a = JSON.stringify((ref[id] ?? []).map((x) => norm(x, new Set())));
			const b = JSON.stringify((got[id] ?? []).map((x) => norm(x, new Set())));
			if (a === b) problems.push(`${runner} ${id}: 알려진 차이(${keys})가 없어졌습니다`);
		}
	}
	assert.deepEqual(problems, []);
}, 1800000);
