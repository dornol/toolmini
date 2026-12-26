import { it } from 'vitest';
// 2만 줄을 넣고 입력칸을 감춘 채 Chromium 프로파일로 찾은 계산 병목 (/url·/qr·/text·/kev·/mask):
// 빨라진 새 코드가 예전 코드와 같은 답을 내는지(예전 코드는 여기 그대로 둠), 그리고 큰 입력에서 금방 끝나는지
import assert from 'node:assert/strict';
import * as U from '../../src/lib/url.ts';
import * as R from '../../src/lib/redact.ts';
import * as T from '../../src/lib/text.ts';
import * as K from '../../src/lib/kev.ts';
import { makeQr, QR_MAX_CHARS } from '../../src/lib/qr.ts';

// 세 번 돌려 가장 빠른 시간: 한 번만 재면 여러 시험 파일이 함께 돌 때 GC·다른 작업에 걸린 한 번으로 비교가 뒤집힌다
const time = (f, n = 3) => {
	let r;
	let best = Infinity;
	for (let i = 0; i < n; i++) {
		const s = performance.now();
		r = f();
		best = Math.min(best, performance.now() - s);
	}
	return [r, best];
};
// 같은 씨앗이면 같은 수열 (실패를 다시 볼 수 있게)
function rng(seed) {
	let x = seed >>> 0 || 1;
	return () => ((x ^= x << 13), (x ^= x >>> 17), (x ^= x << 5), (x >>> 0) / 2 ** 32);
}
const LOG = Array.from({ length: 20000 }, (_, i) => `2026-12-23 10:00:00.123 INFO [main] c.e.App - line ${i} user=u${i % 97} took=${i % 500}ms 한글 ✓ 😀`).join('\n');

// ── /url: 예전 encode (글자마다 toBytes·TextEncoder) ──
const KEEP = { component: /[A-Za-z0-9\-._~!'()*]/, rfc3986: /[A-Za-z0-9\-._~]/, form: /[A-Za-z0-9\-._*]/, uri: /[A-Za-z0-9\-._~!'()*;/?:@&=+$,#]/, all: /(?!)/ };
const hex = (b) => '%' + b.toString(16).toUpperCase().padStart(2, '0');
function oldEncode(s, mode, charset = 'utf-8', lowercase = false) {
	let out = '';
	const unmappable = [];
	for (const ch of s) {
		if (ch.length === 1 && KEEP[mode].test(ch)) out += ch;
		else if (mode === 'form' && ch === ' ') out += '+';
		else {
			const r = U.toBytes(ch, charset);
			unmappable.push(...r.unmappable);
			for (const b of r.bytes) out += lowercase ? hex(b).toLowerCase() : hex(b);
		}
	}
	return { text: out, unmappable: [...new Set(unmappable)] };
}

it('URL 인코딩: 표·공용 TextEncoder 로 바꾼 encode 가 예전과 같은 답 (모드 5개 × 문자셋 3개 × 대소문자, 짝 없는 서로게이트·CP949 밖 글자·이모지 섞은 무작위 글 300개)', () => {
	const pool = ['a', 'Z', '0', ' ', '-', '_', '.', '~', '!', "'", '(', ')', '*', ';', '/', '?', ':', '@', '&', '=', '+', '$', ',', '#', '%', '"', '<', '\n', '\t', 'é', '한', '똠', '햏', '中', 'ß', '€', '😀', '👨‍👩‍👧', '\uD800', '\uDC00', '\u0000', '\u007f', ' ', '�'];
	const r = rng(7);
	for (let n = 0; n < 300; n++) {
		const s = Array.from({ length: 1 + Math.floor(r() * 30) }, () => pool[Math.floor(r() * pool.length)]).join('');
		for (const m of U.ENCODE_MODES) for (const cs of ['utf-8', 'euc-kr', 'cp949']) for (const lc of [false, true]) assert.deepEqual(U.encode(s, m.id, cs, lc), oldEncode(s, m.id, cs, lc), JSON.stringify([s, m.id, cs, lc]));
	}
});

it('URL 인코딩: 2만 줄(2MB)을 모드 5개로 — 같은 기계에서 예전 코드의 절반도 안 걸린다 (Node 에서 1.2초 → 0.3초, Chromium 페이지 3.7초)', () => {
	const [a, ms] = time(() => U.ENCODE_MODES.map((m) => U.encode(LOG, m.id).text));
	const [b, oldMs] = time(() => U.ENCODE_MODES.map((m) => oldEncode(LOG, m.id).text));
	assert.deepEqual(a, b);
	assert.ok(ms * 2 < oldMs, `새 ${Math.round(ms)}ms, 예전 ${Math.round(oldMs)}ms`);
	// 예전 코드까지 돌려 비교해서 느린 CI 에서는 25초쯤 걸린다 (기본 30초에 가까움)
}, 120_000);

it('QR: 7089자(버전 40·L 에 숫자만 넣은 최대)까지는 라이브러리에 맡기고, 넘으면 그래프를 만들기 전에 같은 오류', () => {
	assert.equal(makeQr('1'.repeat(QR_MAX_CHARS), 'L').version, 40);
	assert.throws(() => makeQr('1'.repeat(QR_MAX_CHARS + 1), 'L'), /amount of data is too big/);
	// 7089자 안이라도 담을 수 없으면 라이브러리가 같은 말로 (페이지는 이 말을 「데이터가 너무 깁니다」로 바꾼다)
	assert.throws(() => makeQr('a'.repeat(2954), 'L'), /amount of data is too big/);
	const [, ms] = time(() => assert.throws(() => makeQr(LOG, 'M'), /too big/));
	assert.ok(ms < 50, `${Math.round(ms)}ms`);
});

it('대소문자 형식: 결과 상자에는 앞 200줄만 (headLines 는 줄바꿈 n개 앞까지, 줄이 모자라면 전체)', () => {
	assert.equal(T.headLines('a\nb\nc', 2), 'a\nb');
	assert.equal(T.headLines('a\nb\nc', 3), 'a\nb\nc');
	assert.equal(T.headLines('a\nb\nc\n', 3), 'a\nb\nc');
	assert.equal(T.headLines('abc', 1), 'abc');
	assert.equal(T.headLines('', 5), '');
	assert.equal(T.headLines('\n\n\n', 2), '\n');
	const out = T.convertCase(LOG, 'snake');
	assert.equal(T.headLines(out, 200), out.split('\n').slice(0, 200).join('\n'));
});

it('KEV 「내 제품」: 항목마다 정규화를 한 번만 해도 같은 항목·같은 목록이면 같은 답', () => {
	const items = [
		{ cve: 'CVE-1', vendor: 'Apache', product: 'Tomcat' },
		{ cve: 'CVE-2', vendor: 'Fortinet', product: 'FortiOS' },
		{ cve: 'CVE-3', vendor: 'Microsoft', product: 'Exchange Server' }
	];
	const w = K.parseWatch('tomcat 9.0.80\nfortinet\nMicrosoft Exchange Server 2019\nnginx');
	const first = items.map((x) => K.matches(x, w).map((m) => m.raw));
	assert.deepEqual(first, [['tomcat 9.0.80'], ['fortinet'], ['Microsoft Exchange Server 2019']]);
	// 두 번째(정규화 저장 뒤)와 다른 목록도 그대로
	assert.deepEqual(items.map((x) => K.matches(x, w).map((m) => m.raw)), first);
	assert.deepEqual(items.map((x) => K.matches(x, K.parseWatch('exchange')).length), [0, 0, 1]);
});

// ── /mask: 예전 직접 가릴 말 (낱말마다 정규식) ──
function oldCustom(text, custom) {
	const hits = [];
	for (const w of custom.map((x) => x.trim()).filter((x) => x.length >= 2)) {
		const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		for (const m of text.matchAll(new RegExp(/^\w/.test(w) ? `(?<![\\w])${esc}(?![\\w])` : esc, 'gi'))) hits.push({ start: m.index, end: m.index + m[0].length, value: m[0] });
	}
	hits.sort((a, b) => a.start - b.start || b.end - a.end);
	const out = [];
	for (const h of hits) if (!out.length || h.start >= out.at(-1).end) out.push(h);
	return out.map((h) => [h.start, h.value]);
}
const onlyCustom = { kinds: new Set(['custom']), keepDomains: [] };

it('가리기 직접 가릴 말: 한 정규식으로 합쳐도 예전(낱말마다)과 같은 자리 (겹치는·포함하는·대소문자만 다른·특수문자·한글 낱말, 무작위 400번)', () => {
	const vocab = ['acme', 'ACME', 'acme-prod', 'prod', 'prod-db-01', 'db', 'db-01', '01', 'a.b', 'a+b', '(x)', '[y]', '$z', '홍길동', '길동', '홍길', '-dev', 'dev-', 'é', 'ab', 'abc', 'bcd', 'cd', ' sp', 'x y'];
	const r = rng(11);
	for (let n = 0; n < 400; n++) {
		const custom = Array.from({ length: 1 + Math.floor(r() * 6) }, () => vocab[Math.floor(r() * vocab.length)]);
		const text = Array.from({ length: 1 + Math.floor(r() * 25) }, () => (r() < 0.6 ? vocab[Math.floor(r() * vocab.length)] : [' ', '-', '_', '.', '\n', 'q', '1'][Math.floor(r() * 7)])).join(r() < 0.5 ? '' : ' ');
		assert.deepEqual(R.findAll(text, { ...onlyCustom, custom }).map((h) => [h.start, h.value]), oldCustom(text, custom), JSON.stringify([text, custom]));
	}
});

it('가리기 직접 가릴 말: 2천 개 × 2만 줄 — 예전(낱말마다 원문 전체를 훑음)의 5분의 1도 안 걸린다 (Node 에서 0.25초 → 0.01초)', () => {
	const custom = Array.from({ length: 2000 }, (_, i) => `host-${i}.corp`).concat(['u42', 'c.e.App']);
	const [hits, ms] = time(() => R.findAll(LOG, { ...onlyCustom, custom }));
	const [old, oldMs] = time(() => oldCustom(LOG, custom));
	assert.deepEqual(hits.map((h) => [h.start, h.value]), old);
	assert.ok(ms * 5 < oldMs, `새 ${Math.round(ms)}ms, 예전 ${Math.round(oldMs)}ms`);
	assert.equal(hits.filter((h) => h.value === 'c.e.App').length, 20000);
	assert.equal(hits.filter((h) => h.value === 'u42').length, Math.ceil((20000 - 42) / 97));
});

it('가리기 직접 가릴 말: 정규식 하나가 너무 크면 V8 이 만들지 못해(2만 줄 ≈ 2MB, Invalid regular expression → 페이지가 깨짐) 10만 글자씩 나눈다 — 여러 묶음에 걸쳐도 예전과 같은 자리', () => {
	const lines = LOG.split('\n');
	// 2만 줄 전체를 가릴 말로: 오류 없이, 줄마다 하나
	const big = R.findAll(lines.slice(0, 300).join('\n'), { ...onlyCustom, custom: lines });
	assert.equal(big.length, 300);
	// 여러 묶음(긴 말·짧은 말·서로 포함하는 말이 다른 묶음에 들어감)이어도 예전 코드와 같다
	const r = rng(23);
	const custom = [...lines.slice(0, 3000), ...Array.from({ length: 500 }, () => `u${Math.floor(r() * 97)}`), 'INFO [main]', 'c.e.App - line 1', 'line 12', '10:00'];
	const text = lines.slice(0, 400).join('\n');
	assert.deepEqual(R.findAll(text, { ...onlyCustom, custom }).map((h) => [h.start, h.value]), oldCustom(text, custom));
});
