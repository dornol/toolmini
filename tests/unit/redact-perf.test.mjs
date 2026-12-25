import { it } from 'vitest';
// 긴 한 줄을 붙여 넣어도 멈추지 않는다: 「\b[문자류]+@」 꼴은 @ 가 없는 긴 낱말에서 자리마다 끝까지 훑어 제곱 시간이 걸렸다
// (점·글자 10만 자 한 줄에 홈 감지 5초, /mask 도 같은 redact.ts). 이제 @·:// 둘레에서만 찾고, 결과는 글 전체에 matchAll 한 것과 같다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { findAll, KINDS } from '../../src/lib/redact.ts';
import { detect } from '../../src/lib/detect.ts';

// 같은 자리에서 시작하는 email·urlcred 가 있으니 자리 다음 종류로 줄 세운다
const order = (a, b) => a[1] - b[1] || a[0].localeCompare(b[0]);

const EMAIL = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/g;
const URLCRED = /\b[a-z][\w+.-]*:\/\/([^\s:@/]+):([^\s@/]+)@/gi;
/** 예전 방식(글 전체에 matchAll)으로 낸 정답 */
function reference(text) {
	const out = [];
	for (const m of text.matchAll(URLCRED)) out.push(['urlcred', m.index + m[0].length - 1 - m[2].length, m[2]]);
	for (const m of text.matchAll(EMAIL)) if (!/@(example\.(com|org|net)|[\w-]+\.example)$/i.test(m[0])) out.push(['email', m.index, m[0]]);
	return out.sort(order);
}
const mine = (text, kinds) =>
	findAll(text, { kinds: new Set(kinds), custom: [], keepDomains: [] })
		.map((h) => [h.kind, h.start, h.value])
		.sort(order);

it('결과가 글 전체에 matchAll 한 것과 같다: @·://·점·+·- 를 촘촘히 섞은 글 3만 개 (앞 결과 바로 뒤에서 시작하는 것, 겹친 @·:// 포함)', () => {
	let seed = 2026;
	const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
	const parts = ['u', 'user.name', 'a+b', '-x', '.', '@', '@', 'mail.co', '.com', '.kr', '.example', 'example.com', 'x.y', ' ', '\n', 'https://', 'ftp://', 'u:p', ':', 'p@ss', '/', 'host', '@h.io', 'a', '9', '_', 'Z'];
	let emails = 0, creds = 0;
	const bad = [];
	for (let k = 0; k < 30000; k++) {
		let s = '';
		for (let j = 1 + Math.floor(rnd() * 40); j > 0; j--) s += parts[Math.floor(rnd() * parts.length)];
		const want = reference(s);
		const got = [...mine(s, ['email']), ...mine(s, ['urlcred'])].sort(order);
		if (JSON.stringify(got) !== JSON.stringify(want) && bad.length < 3) bad.push(s);
		emails += want.filter((x) => x[0] === 'email').length;
		creds += want.filter((x) => x[0] === 'urlcred').length;
	}
	assert.deepEqual(bad, []);
	// 시험이 실제로 많이 찾는 글이었는지
	assert.ok(emails > 10000 && creds > 1000, `${emails} ${creds}`);
	// 손으로 고른 경우: 앞 결과가 단어 글자로 끝나고 바로 . 가 이어짐 (\b 가 앞 글자를 봐야 함)
	for (const s of ['x@h.iouser.namehost_@hostmail.co', 'a@b.cc@d.ee', 'https://u:p@h://v:q@k x', 'ftp://a:b@c.d  mail me@site.kr']) assert.deepEqual([...mine(s, ['email']), ...mine(s, ['urlcred'])].sort(order), reference(s), s);
});

it('IPv6: 되짚지 않는 꼴로 바꾼 정규식이 예전 정규식과 같은 것을 찾는다 (IPv4 꼬리·zone·짧은 꼴 섞은 글 4만 개)', () => {
	const OLD = /(?<![\w:.])[0-9a-f:]*:[0-9a-f:]*:[0-9a-f:]*(?:(?<=:)\d{1,3}(?:\.\d{1,3}){3})?(?:%\w+)?(?![\w:]|\.\d)/gi;
	const src = fs.readFileSync(new URL('../../src/lib/redact.ts', import.meta.url), 'utf8');
	const NEW = new RegExp(/each\(\/(\(\?<!\[\\w:\.\]\)\(\?=\[0-9a-f\]\*:[^\n]*?)\/gi, \(m\) =>/.exec(src)[1], 'gi');
	let seed = 4242;
	const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
	const parts = ['::ffff:', '10.0.0.', '1.2.3.4', '::', 'fe80::', '%en0', ':1', '1:', ':', 'a', 'f', '0', '12', '255', '.', '10.1.2.3', 'ffff', '%', ' ', '\n', 'g', 'x', '/', '-', 'de', '2001', ',', '['];
	let hits = 0;
	for (let k = 0; k < 40000; k++) {
		let s = '';
		for (let j = 1 + Math.floor(rnd() * 30); j > 0; j--) s += parts[Math.floor(rnd() * parts.length)];
		const a = [...s.matchAll(OLD)].map((m) => [m.index, m[0]]);
		hits += a.length;
		assert.deepEqual([...s.matchAll(NEW)].map((m) => [m.index, m[0]]), a, s);
	}
	assert.ok(hits > 10000, `${hits}`);
});

it('긴 한 줄(40만 자): 민감정보 찾기 전부·홈 감지가 금방 끝난다', () => {
	const all = KINDS.map((k) => k.kind);
	const hdr = Buffer.from('{"alg":"ES256","b64":false}').toString('base64url');
	for (const [name, s] of [
		['점과 글자 (@ 없음)', 'a.'.repeat(2e5)],
		['JWS 머리 + 점', hdr + '.' + 'a.'.repeat(2e5) + '!'],
		['+ 섞인 낱말 (:// 없음)', 'a+b-'.repeat(1e5)],
		['@ 만 많음', 'a@'.repeat(2e5)],
		[':// 만 많음', 'a://'.repeat(1e5)],
		['go.sum·Maven 좌표 꼴', 'a.b.'.repeat(1e5) + ' v1'],
		// openssl x509 -text 의 공개키·서명 값처럼 콜론 16진이 줄마다 짧게
		['콜론 16진 여러 줄', ('    ' + '00:c3:'.repeat(8) + '\n').repeat(5000)]
	]) {
		const t0 = performance.now();
		findAll(s, { kinds: new Set(all), custom: [], keepDomains: [] });
		detect(s);
		const ms = performance.now() - t0;
		// 예전에는 이 중 여럿이 수 초. 느린 CI 를 생각해 넉넉히
		assert.ok(ms < 1500, `${name}: ${ms.toFixed(0)}ms`);
	}
});

it('콜론 16진 한 줄: IPv6 찾기가 되짚지 않는다 (예전 정규식은 길이의 세제곱: 1500자 0.3초, 3000자 2초, 6000자 17초, 12000자 1분 넘게)', () => {
	// 3600자로 둔다: 예전 정규식이면 수 초라 한도에 확실히 걸리고, 그래도 끝은 나서 멈춤이 아니라 실패가 된다 (정규식은 vitest 시간 제한으로 못 멈춘다)
	const s = 'de:'.repeat(1200) + 'zz';
	const t0 = performance.now();
	findAll(s, { kinds: new Set(['ipv6']), custom: [], keepDomains: [] });
	const ms = performance.now() - t0;
	assert.ok(ms < 300, `${ms.toFixed(0)}ms`);
	// 길이를 100배로 늘려도 (36만 자) 금방
	const t1 = performance.now();
	findAll('de:'.repeat(1.2e5) + 'zz', { kinds: new Set(['ipv6']), custom: [], keepDomains: [] });
	assert.ok(performance.now() - t1 < 1500);
});
