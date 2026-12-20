import { it } from 'vitest';
// url.ts 를 Python 3.13 urllib.parse·Java 21 URLEncoder/URLDecoder 결과(../fixtures/url, make.sh)와 비교한다.
// EUC-KR·CP949 는 브라우저의 TextDecoder('euc-kr')(WHATWG: windows-949)에 기대는데 Node 의 것은 ICU 의 좁은 EUC-KR 이라
// (0x8C63 '똠' 을 못 읽음) 그 부분은 실제 Chrome 에서 url.ts 를 돌려 본다 (Chrome 이 없으면 건너뜀)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import * as U from '../../src/lib/url.ts';

const FX = new URL('../fixtures/url/', import.meta.url);
const C = JSON.parse(fs.readFileSync(new URL('cases.json', FX), 'utf8'));
const P = JSON.parse(fs.readFileSync(new URL('ref-python.json', FX), 'utf8'));
const J = JSON.parse(fs.readFileSync(new URL('ref-java.json', FX), 'utf8'));
const bytesOf = (enc) => [...enc.replace(/%([0-9A-F]{2})|./gi, (m, h) => String.fromCharCode(h ? parseInt(h, 16) : m.charCodeAt(0)))].map((c) => c.charCodeAt(0));

/** 브라우저든 Node 든 같은 모양의 결과를 만든다 (페이지 안에서도 돌도록 문자열로 넘김) */
function compute(U, C, charsets) {
	const out = {};
	for (const cs of charsets) {
		out[cs] = { form: {}, rfc3986: {}, decode: {}, decodePlus: {}, query: {} };
		for (const s of C.encode) {
			out[cs].form[s] = U.encode(s, 'form', cs);
			out[cs].rfc3986[s] = U.encode(s, 'rfc3986', cs);
		}
		for (const s of C.decode) {
			out[cs].decode[s] = U.decode(s, false, cs);
			out[cs].decodePlus[s] = U.decode(s, true, cs);
		}
		for (const s of C.query) out[cs].query[s] = U.parseQuery(s, cs).map((p) => [p.key, p.value]);
	}
	out.punycode = Object.fromEntries(C.punycode.map((s) => [s, U.punycodeDecode(s.slice(4))]));
	return out;
}

function compare(res, cs) {
	const r = res[cs];
	for (const s of C.encode) {
		// 폼(공백 → +): Java URLEncoder 와 글자까지 같다 (EUC-KR 에 없는 글자는 둘 다 ? → %3F)
		assert.equal(r.form[s].text, J.form[cs][s], `form ${cs} ${JSON.stringify(s)}`);
		// RFC 3986: Python quote(safe='~') 와 바이트가 같다 (Python 은 다중 바이트 글자 안의 'c'(0x63) 같은 바이트를 그대로 둔다)
		const py = P.rfc3986[cs][s];
		// Python 의 euc_kr 은 KS X 1001 에 없는 글자를 자모 8바이트(채움 문자 %A4%D4 로 시작)로 바꿔 쓴다. Java·브라우저처럼 우리는 못 바꾼다고 알린다
		if (cs === 'euc-kr' && /%A4%D4/.test(py) && !/^[ㄱ-ㅎㅏ-ㅣ]+$/.test(s)) assert.ok(r.rfc3986[s].unmappable.length, `rfc3986 ${cs} ${JSON.stringify(s)}`);
		else if (typeof py === 'string') {
			assert.deepEqual(bytesOf(r.rfc3986[s].text), bytesOf(py), `rfc3986 ${cs} ${JSON.stringify(s)}`);
			assert.deepEqual(r.rfc3986[s].unmappable, [], `rfc3986 ${cs} ${JSON.stringify(s)}`);
		} else assert.ok(r.rfc3986[s].unmappable.length, `rfc3986 ${cs} ${JSON.stringify(s)}`);
	}
	if (cs === 'euc-kr') for (const s of ['똠방각하', '샾', '펲']) assert.match(P.rfc3986[cs][s], /^%A4%D4/);
	for (const s of C.decode) {
		for (const [k, plus] of [['decode', false], ['decodePlus', true]]) {
			const ours = r[k][s];
			// 디코딩은 브라우저처럼 EUC-KR 도 CP949(상위 집합)로 읽는다: 확장 글자(똠)가 섞인 EUC-KR 표기 데이터도 읽히게
			const py = P[k][cs === 'euc-kr' ? 'cp949' : cs][s];
			// 잘못된 바이트를 몇 개의 U+FFFD 로 바꾸는지는 구현마다 다르다 → 둘 다 바꿨는지만
			if (py.includes('�')) {
				assert.ok(ours.invalidBytes && ours.text.includes('�'), `${k} ${cs} ${s}: ${JSON.stringify(ours.text)}`);
				continue;
			}
			assert.equal(ours.text, py, `${k} ${cs} ${s}`);
			const jv = J.decodePlus[cs === 'euc-kr' ? 'cp949' : cs][s];
			if (plus && typeof jv === 'string') assert.equal(ours.text, jv, `java ${cs} ${s}`);
			// Java URLDecoder 는 잘못된 %(% 하나, %zz, 끝의 %)에 예외, 우리는 그대로 두고 센다
			if (plus && typeof jv !== 'string') assert.ok(ours.invalidEscapes > 0, `${cs} ${s}`);
		}
	}
	for (const s of C.query) {
		const py = P.query[cs === 'euc-kr' ? 'cp949' : cs][s];
		if (JSON.stringify(py).includes('\\ufffd') || py.some(([k, v]) => /�/.test(k + v))) continue;
		assert.deepEqual(r.query[s], py, `query ${cs} ${s}`);
	}
}

it('UTF-8: 폼·RFC 3986·디코딩·쿼리가 Python·Java 와 같고, encodeURIComponent·encodeURI 와도 같다', () => {
	const res = compute(U, C, ['utf-8']);
	compare(res, 'utf-8');
	for (const s of C.encode) {
		assert.equal(U.encode(s, 'component').text, encodeURIComponent(s), s);
		assert.equal(U.encode(s, 'uri').text, encodeURI(s), s);
	}
	assert.deepEqual(res.punycode, P.punycode);
});

it('Node 의 TextDecoder(euc-kr)는 브라우저와 달리 CP949 확장 글자를 못 읽는다 (그래서 아래는 Chrome 에서)', () => {
	assert.notEqual(new TextDecoder('euc-kr').decode(new Uint8Array([0x8c, 0x63])), '똠');
});

const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

it.skipIf(!CHROME)('EUC-KR·CP949: 실제 Chrome 에서 돌린 url.ts 가 Java(EUC-KR·MS949)·Python(euc_kr·cp949)과 같다', () => {
	const js = stripTypeScriptTypes(fs.readFileSync(new URL('../../src/lib/url.ts', import.meta.url), 'utf8')).replace(/^export /gm, '');
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-url-'));
	const page = path.join(dir, 'p.html');
	const script = `${js}\nconst U = { encode, decode, parseQuery, punycodeDecode };\nconst C = ${JSON.stringify(C)};\nconst res = (${compute.toString()})(U, C, ['euc-kr', 'cp949']);\nconst b = new TextEncoder().encode(JSON.stringify(res)); let s = ''; for (const x of b) s += String.fromCharCode(x);\ndocument.getElementById('out').textContent = 'RESULT' + btoa(s) + 'END';`;
	fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><pre id="out">ERROR</pre><script>try {\n${script}\n} catch (e) { document.getElementById('out').textContent = 'FAIL ' + e; }</script>`);
	const dom = execFileSync(CHROME, ['--headless=new', '--disable-gpu', `--user-data-dir=${path.join(dir, 'profile')}`, '--dump-dom', 'file://' + page], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 });
	const m = /RESULT([A-Za-z0-9+/=]+)END/.exec(dom);
	assert.ok(m, dom.slice(0, 500));
	const res = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
	compare(res, 'euc-kr');
	compare(res, 'cp949');
	// CP949 확장 글자: EUC-KR 로는 못 바꾸고(?), CP949 로는 바꾼다
	assert.equal(res.cp949.form['똠방각하'].text, '%8C%63%B9%E6%B0%A2%C7%CF');
	assert.deepEqual(res['euc-kr'].form['똠방각하'].unmappable, ['똠']);
	assert.equal(res.cp949.decode['%8C%63%B9%E6'].text, '똠방');
}, 120000);
