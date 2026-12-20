import { it } from 'vitest';
// curl.ts 단위 테스트: cases.txt 의 명령을 curl 8.17 이 실제로 보낸 요청(../fixtures/curl/curl.json, run.sh 로 다시 만듦)과
// parseCurl 이 읽은 요청 모델(메서드·URL·헤더·본문·multipart·리다이렉트)을 비교하고, 생성 코드가 curl 처럼 동작하도록 넣는 옵션을 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as C from '../../src/lib/curl.ts';
import { CASES } from '../fixtures/curl/gen.mjs';
import { normTarget, byCase } from '../fixtures/curl/compare.mjs';

const FX = new URL('../fixtures/curl/', import.meta.url);
const log = byCase(JSON.parse(fs.readFileSync(new URL('curl.json', FX), 'utf8')));
const dataFile = (p) => fs.readFileSync(new URL('data/' + p.replace(/^\/data\//, ''), FX));
const hdr = (rec, name) => rec.headers.filter(([k]) => k.toLowerCase() === name.toLowerCase()).map(([, v]) => v);
// capture.py 는 헤더를 Latin-1 로 읽는다
const utf8 = (s) => Buffer.from(s, 'latin1').toString('utf8');

function parts(rec) {
	const ct = hdr(rec, 'content-type')[0];
	const b = /boundary=(\S+)/.exec(ct)[1];
	return Buffer.from(rec.body, 'base64')
		.toString('latin1')
		.split('--' + b)
		.slice(1, -1)
		.map((p) => {
			const i = p.indexOf('\r\n\r\n');
			const head = utf8(p.slice(2, i));
			return {
				name: /name="((?:[^"\\]|\\.)*)"/.exec(head)[1],
				filename: /filename="([^"]*)"/.exec(head)?.[1],
				type: /Content-Type: (.*)/i.exec(head)?.[1].trim(),
				data: Buffer.from(p.slice(i + 4, -2), 'latin1')
			};
		});
}

it('cases.txt 의 명령마다 curl 이 실제로 보낸 요청이 있다', () => {
	for (const c of CASES) assert.ok(log[c.id]?.length, c.id);
	assert.equal(CASES.length, 42);
});

it('parseCurl 이 읽은 메서드·URL·헤더·본문이 curl 이 보낸 것과 같다', () => {
	for (const c of CASES) {
		const r = C.parseCurl(c.cmd);
		const [rec, ...more] = log[c.id];
		const tag = `${c.id}: ${c.cmd}`;
		// 리다이렉트: -L 이면 /final 까지 두 번, 아니면 한 번
		assert.equal(more.length, r.follow && /\/redirect\//.test(r.url) ? 1 : 0, tag);
		assert.equal(r.method, rec.method, tag);
		const u = new URL(r.url);
		assert.equal(normTarget(u.pathname + u.search), normTarget(rec.target), tag);
		for (const [k, v] of r.headers) {
			if (k === 'Accept-Encoding' && r.compressed) continue; // curl 의 값은 빌드에 따라 다르다 (br·zstd)
			if (k === 'Content-Type' && r.body?.kind === 'multipart') continue;
			assert.deepEqual(hdr(rec, k).map(utf8), [v], `${tag} ${k}`);
		}
		if (r.user) assert.deepEqual(hdr(rec, 'Authorization'), ['Basic ' + Buffer.from(r.user.join(':')).toString('base64')], tag);
		// 명령에 없는데 curl 이 붙인 Content-Type 은 모델에도 있어야 한다 (생성 코드가 그대로 보내므로)
		const ct = hdr(rec, 'content-type')[0];
		if (ct && !/^multipart/.test(ct)) assert.equal(r.headers.find(([k]) => k === 'Content-Type')?.[1], ct, tag);
		if (!ct) assert.ok(!r.headers.some(([k]) => k === 'Content-Type'), tag);
		const body = Buffer.from(rec.body, 'base64');
		if (!r.body) assert.equal(body.length, 0, tag);
		else if (r.body.kind === 'text') assert.deepEqual(body, r.body.file ? dataFile(r.body.file) : Buffer.from(r.body.text), tag);
		else {
			assert.match(ct, /^multipart\/form-data; boundary=/, tag);
			const got = parts(rec);
			assert.equal(got.length, r.body.parts.length, tag);
			r.body.parts.forEach((p, i) => {
				assert.equal(got[i].name, p.name, tag);
				if (p.file) {
					assert.deepEqual(got[i].data, dataFile(p.value), tag);
					assert.equal(got[i].filename, p.filename ?? p.value.replace(/^.*\//, ''), tag);
					assert.equal(got[i].type, p.type ?? C.curlFileType(p.filename ?? p.value), tag);
				} else {
					assert.equal(got[i].data.toString('utf8'), p.value, tag);
					assert.equal(got[i].filename, undefined, tag);
					assert.equal(got[i].type, p.type, tag);
				}
			});
		}
	}
});

it('생성 코드는 curl 처럼 -L 이 있을 때만 리다이렉트를 따라간다', () => {
	const o = { jsonObject: true };
	const no = C.parseCurl('curl http://capture:8080/redirect/302');
	const yes = C.parseCurl('curl -L http://capture:8080/redirect/302');
	assert.match(C.toFetch(no, o), /redirect: "manual"/);
	assert.doesNotMatch(C.toFetch(yes, o), /redirect:/);
	assert.match(C.toPythonRequests(no, o), /allow_redirects=False/);
	assert.doesNotMatch(C.toPythonRequests(yes, o), /allow_redirects/);
	assert.match(C.toPythonRequests(C.parseCurl('curl -I -L http://capture:8080/h'), o), /requests\.head\([\s\S]*allow_redirects=True/);
	assert.match(C.toSpringRestClient(yes, o), /followRedirects\(HttpClient\.Redirect\.NORMAL\)/);
	assert.match(C.toSpringRestClient(yes, o), /^import org\.springframework\.http\.client\.JdkClientHttpRequestFactory;$/m);
	assert.doesNotMatch(C.toSpringRestClient(no, o), /followRedirects/);
	assert.match(C.toJavaHttpClient(yes, o), /followRedirects\(HttpClient\.Redirect\.NORMAL\)/);
});

it('fetch multipart 파일은 curl 처럼 확장자로 정한 타입, Python 은 한글 -u 를 UTF-8 바이트로', () => {
	const o = { jsonObject: true };
	assert.match(C.toFetch(C.parseCurl("curl -F 'img=@/data/dot.png' http://x/u"), o), /\{ type: "image\/png" \}/);
	assert.match(C.toFetch(C.parseCurl("curl -F 'm={};type=application/json' http://x/u"), o), /filename="blob"/);
	const py = C.toPythonRequests(C.parseCurl("curl -u '사용자:비밀' http://x/a"), o);
	assert.match(py, /auth=\("사용자"\.encode\("utf-8"\), "비밀"\.encode\("utf-8"\)\)/);
	assert.doesNotMatch(py, /Latin-1/);
});
