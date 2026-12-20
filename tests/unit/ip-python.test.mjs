import { it } from 'vitest';
// ip.ts 를 Python ipaddress(3.13·3.14, 결과 같음)와 비교한다. 기준값은 ../fixtures/ip/make.sh 가 cases.json 으로 만든 ref-*.json
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as P from '../../src/lib/ip.ts';

const C = JSON.parse(fs.readFileSync(new URL('../fixtures/ip/cases.json', import.meta.url), 'utf8'));
const refs = ['3.13', '3.14'].map((v) => JSON.parse(fs.readFileSync(new URL(`../fixtures/ip/ref-${v}.json`, import.meta.url), 'utf8')));
const tryf = (f) => {
	try {
		return f();
	} catch (e) {
		return { error: e.message };
	}
};

// 일부러 Python 과 다르게 둔 것
// 앞뒤 공백: 붙여 넣기 편하게 지운다 (Python 은 오류)
const TRIMMED = new Set([' 10.0.0.1 ', '1.2.3.4 ', '1.2.3.4/ 24']);
// 5f00::/16 SRv6 SID (RFC 9602, 2024): IANA 표에서 Globally Reachable=False. Python 표는 그 전 것
const NEWER_REGISTRY = new Set(['5f00::1']);
// IPv4 매핑 네트워크: 우리는 주소처럼 안의 IPv4 로 판단 (Python 은 주소 ::ffff:8.8.8.8 은 global, 네트워크 ::ffff:8.8.0.0/112 는 아니라고 해 어긋남)
const MAPPED_NET = new Set(['::ffff:8.8.0.0/112']);

it('Python 3.13 과 3.14 의 기준값이 같다', () => {
	const strip = ({ python, ...r }) => r;
	assert.deepEqual(strip(refs[0]), strip(refs[1]));
});

it('주소: 파싱 성공·실패, 줄인 표기, 펼친 표기, 역방향 DNS, global 여부가 Python 과 같다', () => {
	const R = refs[0];
	let checked = 0;
	for (const s of C.addr) {
		const want = R.addr[s];
		const a = tryf(() => P.parseAddr(s));
		if (TRIMMED.has(s)) {
			assert.ok(want.error && !a.error, s);
			continue;
		}
		assert.equal(!!a.error, !!want.error, `${JSON.stringify(s)}: ours ${a.error ?? 'ok'}, python ${want.error ?? 'ok'}`);
		if (a.error) continue;
		const zone = a.zone !== undefined ? '%' + a.zone : '';
		assert.equal(P.formatAddr(a.v, a.n) + zone, want.str, s);
		// IPv4 매핑 주소를 펼칠 때 Python 은 끝을 점 표기로, 우리는 16진 8그룹으로 쓴다 (둘 다 같은 주소)
		const full = a.v === 4 ? P.formatV4(a.n) : P.formatV6(a.n, { full: true });
		if (a.v === 6 && a.n >> 32n === 0xffffn) assert.equal(P.parseAddr(want.exploded).n, a.n, s);
		else assert.equal(full + zone, want.exploded, s);
		// 역방향 DNS: Python 은 zone(%eth0)까지 PTR 이름에 넣는데, zone 은 그 호스트 안에서만 뜻이 있어 DNS 이름에 넣지 않는다
		if (a.zone !== undefined) assert.equal(P.reverseDns(a), want.reverse.slice(want.reverse.indexOf('%') + 2), s);
		else assert.equal(P.reverseDns(a), want.reverse, s);
		// global: 우리가 단정하는 것(true/false)만 비교한다. null 은 멀티캐스트·6to4·Teredo·미할당처럼 한쪽으로 말하기 어려운 것
		const k = P.classify({ v: a.v, n: a.n, len: a.v === 4 ? 32 : 128 });
		if (k.global !== null && !NEWER_REGISTRY.has(s)) assert.equal(k.global, want.is_global, `${s} ${k.name}`);
		checked++;
	}
	assert.ok(checked >= 80, String(checked));
	assert.equal(P.classify(P.parseNet('5f00::1').net).global, false);
});

it('네트워크: 마스크·호스트 마스크 입력, 네트워크·브로드캐스트·마스크·주소 수·첫/끝 호스트·호스트 비트·global 이 Python 과 같다', () => {
	const R = refs[0];
	for (const s of C.net) {
		const want = R.net[s];
		const p = tryf(() => P.parseNet(s));
		if (TRIMMED.has(s)) {
			assert.ok(want.error && !p.error, s);
			continue;
		}
		assert.equal(!!p.error, !!want.error, `${JSON.stringify(s)}: ours ${p.error ?? 'ok'}, python ${want.error ?? 'ok'}`);
		if (p.error) continue;
		const i = P.info(p.net);
		assert.deepEqual(
			{ str: P.formatNet(p.net), network: i.network, broadcast: P.formatAddr(p.net.v, P.last(p.net)), netmask: i.netmask, hostmask: i.wildcard, num: String(i.total), hostBits: p.hostBits },
			{ str: want.str, network: want.network, broadcast: want.broadcast, netmask: want.netmask, hostmask: want.hostmask, num: want.num, hostBits: want.hostBits },
			s
		);
		if (p.net.v === 4) assert.deepEqual([i.firstHost, i.lastHost], [want.hosts[0], want.hosts.at(-1)], s);
		if (i.kind.global !== null && !MAPPED_NET.has(s)) assert.equal(i.kind.global, want.is_global, `${s} ${i.kind.name}`);
	}
});

it('특수 블록을 품은 넓은 범위는 공인/사설로 단정하지 않는다', () => {
	for (const s of ['0.0.0.0/0', '::/0', '172.16.0.0/11', '100.0.0.0/8', 'fc00::/6', '::ffff:0:0/96']) {
		const k = P.classify(P.parseNet(s).net);
		assert.equal(k.global, null, s);
		assert.match(k.name, /여러 용도가 섞인 범위/, s);
	}
	assert.equal(P.classify(P.parseNet('8.0.0.0/8').net).global, true);
	assert.equal(P.classify(P.parseNet('10.1.0.0/16').net).global, false);
});

it('zone 이 빈 주소(fe80::1%)는 거부한다', () => {
	assert.throws(() => P.parseAddr('fe80::1%'), /zone/);
	assert.equal(P.parseAddr('fe80::1%eth0').zone, 'eth0');
});

it('서브넷 나누기, 범위 → CIDR, 합치기, 빼기가 Python 과 같다', () => {
	const R = refs[0];
	C.subnets.forEach(([n, l], j) => {
		const r = P.subnets(P.parseNet(n).net, l, 8);
		assert.deepEqual({ count: String(r.count), first: r.list.map(P.formatNet) }, R.subnets[j], `${n} → /${l}`);
	});
	C.range.forEach(([a, b], j) => {
		const A = P.parseAddr(a);
		assert.deepEqual(P.rangeToCidrs(A.v, A.n, P.parseAddr(b).n).map(P.formatNet), R.range[j], `${a}-${b}`);
	});
	C.collapse.forEach((l, j) => assert.deepEqual(P.collapse(l.map((x) => P.parseNet(x).net)).map(P.formatNet), R.collapse[j], l.join(' ')));
	C.exclude.forEach(([a, b], j) => {
		const got = tryf(() => P.exclude(P.parseNet(a).net, P.parseNet(b).net).map(P.formatNet));
		if (Array.isArray(R.exclude[j])) assert.deepEqual(got, R.exclude[j], `${a} - ${b}`);
		else assert.ok(got.error, `${a} - ${b}`);
	});
});
