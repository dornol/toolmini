import { it } from 'vitest';
// dns.ts 를 실제 구현과 맞춘다 (tests/fixtures/dns, make.sh 로 다시 만듦): BIND 9.20 에 올린 합성 영역을 dig 로 물은 TXT 표시 형식,
// openssl 이 읽은 DKIM 키 비트 수, checkdmarc 의 SPF·DMARC 해석, Python ipaddress 역방향 이름, libidn2 IDN 변환
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as D from '../../src/lib/dns.ts';

const FX = new URL('../fixtures/dns/', import.meta.url);
const read = (f) => JSON.parse(fs.readFileSync(new URL(f, FX), 'utf8'));
const R = read('records.json');
const KEYS = read('keys/keys.json');
const PY = read('ref-python.json');
// dig +short TXT 한 줄 = 레코드 하나 (Cloudflare DoH JSON 의 data 와 같은 표시 형식)
const DIG = {};
for (const l of fs.readFileSync(new URL('dig.txt', FX), 'utf8').trimEnd().split('\n')) {
	const [n, v] = l.split('\t');
	(DIG[n] ??= []).push(v);
}
const txt = (name) => DIG[name].map(D.txtValue);

it('TXT 표시 형식(dig·Cloudflare): 여러 문자열 잇기, \\" \\\\ 와 \\DDD(UTF-8 바이트) 풀기', () => {
	for (const r of R.txt) assert.deepEqual(txt(r.name).sort(), [...r.txt].sort(), r.name);
	assert.ok(DIG.long[0].includes('" "'), '255 바이트가 넘으면 문자열 여러 개');
	for (const k of KEYS) assert.deepEqual(txt(`${k.selector}._domainkey`), [k.record], k.selector);
	// Google 처럼 따옴표 없이 오면 그대로
	assert.equal(D.txtValue('v=spf1 -all'), 'v=spf1 -all');
});

it('DKIM 키 길이: openssl 이 읽은 비트 수와 같다 (SPKI·PKCS#1·공백 섞인 p=·Ed25519·폐기)', () => {
	for (const k of KEYS) {
		const r = D.dkimKeyBits(txt(`${k.selector}._domainkey`)[0]);
		assert.deepEqual({ alg: r.alg, bits: r.bits, revoked: r.revoked }, { alg: k.alg, bits: k.bits, revoked: k.selector === 'revoked' }, k.selector);
	}
});

it('SPF: checkdmarc 와 같은 판단 (여러 레코드, all, 조회 수 10 제한, redirect)', () => {
	for (const r of R.txt.filter((x) => x.spf)) {
		const ref = PY.spf[r.name];
		const ours = D.parseSpf(txt(r.name));
		const msg = `${r.name}: ${JSON.stringify(ref)}`;
		if (/multiple SPF/.test(ref.error ?? '')) {
			assert.ok(ours.warnings.some((w) => w.includes('여러 개')), msg);
			continue;
		}
		assert.equal(ours.record, ref.record, msg);
		// 이 영역의 include 는 안쪽에 조회가 없어 맨 위 개수가 곧 전체 개수
		assert.equal(ours.lookups, ref.lookups, msg);
		assert.equal(ours.warnings.some((w) => w.includes('permerror') && w.includes('10')), /11\/10/.test(ref.error ?? ''), msg);
		const allQ = { softfail: '~all', fail: '-all', pass: '+all', neutral: '?all' };
		if (ours.all) assert.equal(ours.all.startsWith('-') || ours.all.startsWith('~') || ours.all.startsWith('?') ? ours.all : '+all', allQ[ref.all], msg);
		else assert.ok(r.name === 'spf-noall' ? ref.all === 'neutral' : ours.redirect, msg);
	}
});

it('DMARC: checkdmarc 와 같은 태그 값, RFC 9989(DMARCbis) 기준 안내', () => {
	for (const r of R.txt.filter((x) => x.dmarc)) {
		const ref = PY.dmarc[r.name];
		const ours = D.parseDmarc(txt(r.name));
		const msg = `${r.name}: ${JSON.stringify(ref)}`;
		assert.ok(ref.valid, msg);
		if (ours.tags.p) assert.equal(ours.tags.p, ref.tags.p, msg);
		else assert.equal(ref.tags.p, 'none', msg);
		if (ours.tags.rua) assert.deepEqual(ours.tags.rua.split(',').map((s) => s.trim().replace(/^mailto:/, '')), ref.tags.rua.map((x) => x.address), msg);
		if (ref.warnings.some((w) => /pct tag was removed/.test(w))) assert.ok(ours.warnings.some((w) => w.includes('pct') && w.includes('RFC 9989')), msg);
		if (ref.warnings.some((w) => /missing p tag/.test(w))) assert.ok(ours.warnings.some((w) => w.includes('p 태그') && w.includes('none')), msg);
		if (ref.warnings.some((w) => /rua tag .* not found/.test(w))) assert.ok(ours.warnings.some((w) => w.includes('rua')), msg);
	}
});

it('역방향 이름: Python ipaddress.reverse_pointer 와 같다 (잘못된 IP 는 null)', () => {
	for (const ip of R.ips) assert.equal(D.ptrName(ip), PY.ptr[ip] && PY.ptr[ip], ip);
});

it('도메인 정규화: libidn2(dig 가 쓰는 IDN) 와 같은 퓨니코드, 다른 점은 브라우저(WHATWG URL) 규칙', () => {
	const idn = read('ref-idn2.json');
	// libidn2 는 IDNA2008 이라 이모지(☕)·하이픈으로 시작하는 라벨을 거부하지만 브라우저 주소창(WHATWG)은 받아들인다
	const KNOWN = { '☕.example': 'xn--53h.example', '-bad.example.com': '-bad.example.com' };
	for (const d of R.domains) {
		const r = D.normalizeDomain(d);
		if (d in KNOWN) {
			assert.equal(idn[d], null, d);
			assert.equal(r.ok && r.name, KNOWN[d], d);
			continue;
		}
		if (d === 'exa mple.com') {
			assert.equal(r.ok, false, d);
			continue;
		}
		// idn2 는 URL·이메일·포트를 모르고 글자 전체를 바꾸므로, 우리가 걷어낸 뒤의 호스트를 idn2 결과 안에서 찾는다
		assert.ok(r.ok, d);
		const host = idn[d].replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/^.*@/, '').replace(/:\d+$/, '').replace(/\.$/, '');
		assert.equal(r.name, host, d);
	}
});
