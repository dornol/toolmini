import { it } from 'vitest';
// redact.ts 를 실제 비밀 탐지기 gitleaks 8.30·detect-secrets 1.5 와 맞춘다 (tests/fixtures/redact, run.sh·Docker 시험 redact 가 만듦).
// 시험 파일은 gen.mjs 가 고정 시드로 그때그때 만든다 (진짜 키와 형식이 같은 글을 저장소에 두지 않으려고) — 저장한 것은 탐지기가 찾은 위치뿐.
// 원본에서 탐지기가 찾은 곳은 모두 우리가 가리고, 가린 결과에선 gitleaks 가 아무것도 못 찾고, 원래 비밀 값은 한 글자도 남지 않는다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { redact, findAll, defaultKinds, luhn } from '../../src/lib/redact.ts';
import { files, secrets, CARDS, IPV6 } from '../fixtures/redact/gen.mjs';

const REF = JSON.parse(fs.readFileSync(new URL('../fixtures/redact/findings.json', import.meta.url), 'utf8'));
const O = { kinds: defaultKinds(), style: 'fake', custom: [], keepDomains: [] };
const F = files();

/** 파일 안의 우리 탐지를 줄(1부터)·칸(1부터, 끝 포함) 범위로 */
function spans(text) {
	const starts = [0];
	for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
	const at = (i) => {
		let l = 0;
		while (l + 1 < starts.length && starts[l + 1] <= i) l++;
		return [l + 1, i - starts[l] + 1];
	};
	return findAll(text, O).map((h) => ({ kind: h.kind, from: at(h.start), to: at(h.end - 1) }));
}
const covers = (ss, line, c1, c2) => ss.some((s) => (s.from[0] < line || (s.from[0] === line && s.from[1] <= c2)) && (s.to[0] > line || (s.to[0] === line && s.to[1] >= c1)));

it('gitleaks 가 원본에서 찾은 23곳을 우리가 모두 가린다', () => {
	assert.equal(REF.orig.gitleaks.length, 23);
	const missed = REF.orig.gitleaks.filter(([file, line, c1, c2]) => !covers(spans(F[file]), line, c1, c2));
	assert.deepEqual(missed, []);
});

it('detect-secrets 가 원본에서 찾은 줄에는 모두 우리 탐지가 있다', () => {
	const missed = REF.orig['detect-secrets'].filter(([file, line]) => !spans(F[file]).some((s) => s.from[0] <= line && s.to[0] >= line));
	assert.deepEqual(missed, []);
});

it('가린 결과: gitleaks 는 0건, detect-secrets 는 이름·머리줄만 보는 규칙(Secret Keyword·Private Key)뿐', () => {
	assert.deepEqual(REF.masked.gitleaks, []);
	assert.deepEqual([...new Set(REF.masked['detect-secrets'].map((x) => x[2]))].sort(), ['Private Key', 'Secret Keyword']);
});

it('원래 비밀 값(개인키는 줄마다)이 가린 결과 어디에도 남지 않는다 — 끝이 - 인 키, 형식으로만 아는 키 포함', () => {
	const s = secrets();
	const masked = Object.fromEntries(Object.entries(F).map(([n, t]) => [n, redact(t, O).text]));
	const all = Object.values(masked).join('\n');
	const leaked = [];
	for (const [k, v] of Object.entries(s)) {
		for (const part of k === 'privkeyBody' ? v.split('\n') : [v]) if (all.includes(part)) leaked.push(k);
	}
	assert.deepEqual(leaked, []);
	// 키 이름 없이 로그에 그냥 나온 Hugging Face·Twilio·DigitalOcean·Shopify 키, 끝이 - 인 OpenAI 키
	assert.match(masked['app.log'], /hf hf_<가림-\d+>, twilio SK<가림-\d+>, do dop_v1_<가림-\d+>, shopify shpat_<가림-\d+>, openai sk-proj-<가림-\d+>\n/);
});

it('카드번호 Luhn 이 python-stdnum, IPv6 판정이 Python ipaddress 와 같다', () => {
	for (const c of CARDS) assert.equal(luhn(c), REF.python.cards[c], c);
	// ipaddress 가 거르는 것은 우리도 안 잡고, 받는 것은 잡는다 (::1·1::·::2·문서용 2001:db8::/32 는 일부러 둠)
	const keep = new Set(['2001:db8::1', '1::', '::2', '::ffff:192.0.2.1']);
	for (const v of IPV6) {
		const hit = findAll(`from ${v} ok`, { kinds: new Set(['ipv6']), custom: [], keepDomains: [] });
		assert.equal(hit.length === 1 && hit[0].value === v, REF.python.ipv6[v] && !keep.has(v), v);
	}
});

it('IPv4 가 붙은 IPv6 는 한 주소로 가린다 (예전엔 ::ffff:10 까지만 잡아 주소가 깨졌다)', () => {
	assert.equal(redact('addr=::ffff:10.1.2.3, next', O).text, 'addr=2001:db8::1, next');
	assert.equal(redact('addr=::ffff:192.0.2.1', O).text, 'addr=::ffff:192.0.2.1');
});
