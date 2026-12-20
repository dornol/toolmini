/**
 * IPv4 / IPv6 주소·CIDR 계산.
 * 주소는 bigint 하나로 다룬다 (v4: 32비트, v6: 128비트). 동작은 Python ipaddress 모듈과 맞춘다.
 */

export type Ver = 4 | 6;
export type Addr = { v: Ver; n: bigint; zone?: string };
export type Net = { v: Ver; n: bigint; len: number };

export class IpError extends Error {}

const BITS = { 4: 32, 6: 128 } as const;
export const bits = (v: Ver) => BITS[v];
const full = (v: Ver) => (1n << BigInt(BITS[v])) - 1n;
export const maskOf = (v: Ver, len: number) => full(v) ^ ((1n << BigInt(BITS[v] - len)) - 1n);
export const hostMaskOf = (v: Ver, len: number) => (1n << BigInt(BITS[v] - len)) - 1n;

// ── 파싱 ──

function parseV4(s: string): bigint {
	const parts = s.split('.');
	if (parts.length !== 4) throw new IpError(`IPv4 주소는 점으로 나눈 네 부분이어야 합니다: ${s}`);
	let n = 0n;
	for (const p of parts) {
		if (!/^\d{1,3}$/.test(p)) throw new IpError(`잘못된 옥텟 "${p}" (0~255 숫자)`);
		// 0으로 시작하는 옥텟은 8진수로 읽는 구현(inet_aton)이 있어 뜻이 갈린다. Python도 거부한다.
		if (p.length > 1 && p[0] === '0') throw new IpError(`옥텟 "${p}"이 0으로 시작합니다 — 8진수로 해석하는 구현이 있어 모호합니다`);
		const x = Number(p);
		if (x > 255) throw new IpError(`옥텟 ${p}이 255보다 큽니다`);
		n = (n << 8n) | BigInt(x);
	}
	return n;
}

function parseV6(s: string): bigint {
	let tail: bigint[] = [];
	let str = s;
	// 끝에 IPv4 표기(::ffff:1.2.3.4)가 붙은 경우
	const m = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(str);
	if (m) {
		const v4 = parseV4(m[2]);
		tail = [v4 >> 16n, v4 & 0xffffn];
		str = m[1].endsWith('::') ? m[1] : m[1].slice(0, -1);
	}
	const dbl = str.split('::');
	if (dbl.length > 2) throw new IpError('"::"는 한 번만 쓸 수 있습니다');
	const grp = (x: string) => {
		if (x === '') return [];
		return x.split(':').map((h) => {
			if (!/^[0-9a-fA-F]{1,4}$/.test(h)) throw new IpError(`잘못된 IPv6 그룹 "${h}"`);
			return BigInt('0x' + h);
		});
	};
	const head = grp(dbl[0]);
	const rest = dbl.length === 2 ? grp(dbl[1]) : [];
	const given = head.length + rest.length + tail.length;
	let groups: bigint[];
	if (dbl.length === 2) {
		if (given > 7) throw new IpError('"::"가 있는데 그룹이 이미 8개입니다');
		groups = [...head, ...Array(8 - given).fill(0n), ...rest, ...tail];
	} else {
		if (given !== 8) throw new IpError(`IPv6 주소는 그룹 8개여야 합니다 (지금 ${given}개)`);
		groups = [...head, ...tail];
	}
	return groups.reduce((a, g) => (a << 16n) | g, 0n);
}

export function parseAddr(input: string): Addr {
	let s = input.trim();
	if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
	if (!s) throw new IpError('주소가 비어 있습니다');
	if (s.includes(':')) {
		let zone: string | undefined;
		const z = s.indexOf('%');
		if (z >= 0) {
			zone = s.slice(z + 1);
			s = s.slice(0, z);
			if (!zone) throw new IpError('"%" 뒤 영역(zone) 이름이 비어 있습니다 (예: fe80::1%eth0)');
		}
		return { v: 6, n: parseV6(s), zone };
	}
	return { v: 4, n: parseV4(s) };
}

/** 넷마스크(255.255.255.0) 또는 호스트마스크(0.0.0.255)를 접두사 길이로 */
function maskToLen(v: Ver, m: bigint): number | null {
	for (let len = 0; len <= BITS[v]; len++) {
		if (maskOf(v, len) === m) return len;
	}
	for (let len = 0; len <= BITS[v]; len++) {
		if (hostMaskOf(v, len) === m) return len;
	}
	return null;
}

export type ParsedNet = { net: Net; addr: Addr; hostBits: boolean };

/** "a.b.c.d/len", "a.b.c.d/255.255.255.0", "addr" (단일 주소). strict가 아니면 호스트 비트를 지운다 */
export function parseNet(input: string): ParsedNet {
	const s = input.trim();
	const slash = s.indexOf('/');
	const addr = parseAddr(slash < 0 ? s : s.slice(0, slash));
	let len: number = BITS[addr.v];
	if (slash >= 0) {
		const p = s.slice(slash + 1).trim();
		if (/^\d{1,3}$/.test(p)) {
			len = Number(p);
			if (len > BITS[addr.v]) throw new IpError(`접두사 길이는 0~${BITS[addr.v]}입니다`);
		} else if (addr.v === 4 && p.includes('.')) {
			const l = maskToLen(4, parseV4(p));
			if (l === null) throw new IpError(`연속되지 않은 마스크입니다: ${p}`);
			len = l;
		} else throw new IpError(`잘못된 접두사 "${p}"`);
	}
	const n = addr.n & maskOf(addr.v, len);
	return { net: { v: addr.v, n, len }, addr, hostBits: n !== addr.n };
}

// ── 표기 ──

export function formatV4(n: bigint): string {
	return [24n, 16n, 8n, 0n].map((s) => String((n >> s) & 255n)).join('.');
}

/** RFC 5952: 소문자, 앞자리 0 생략, 가장 긴(동률이면 앞쪽) 0 그룹 연속 2개 이상을 :: 로 */
export function formatV6(n: bigint, opts: { full?: boolean } = {}): string {
	const g = Array.from({ length: 8 }, (_, i) => Number((n >> BigInt((7 - i) * 16)) & 0xffffn));
	if (opts.full) return g.map((x) => x.toString(16).padStart(4, '0')).join(':');
	let best = -1,
		bestLen = 1;
	for (let i = 0; i < 8; ) {
		if (g[i] !== 0) {
			i++;
			continue;
		}
		let j = i;
		while (j < 8 && g[j] === 0) j++;
		if (j - i > bestLen) {
			best = i;
			bestLen = j - i;
		}
		i = j;
	}
	// IPv4 매핑 주소는 끝 32비트를 점 표기로 (RFC 5952 §5)
	if (n >> 32n === 0xffffn) return '::ffff:' + formatV4(n & 0xffffffffn);
	const hex = (a: number[]) => a.map((x) => x.toString(16)).join(':');
	if (best < 0) return hex(g);
	return hex(g.slice(0, best)) + '::' + hex(g.slice(best + bestLen));
}

export const formatAddr = (v: Ver, n: bigint) => (v === 4 ? formatV4(n) : formatV6(n));
export const formatNet = (x: Net) => `${formatAddr(x.v, x.n)}/${x.len}`;

export function toBinary(v: Ver, n: bigint): string {
	const b = n.toString(2).padStart(BITS[v], '0');
	const size = v === 4 ? 8 : 16;
	return b.match(new RegExp(`.{${size}}`, 'g'))!.join(v === 4 ? '.' : ':');
}

export function reverseDns(a: Addr): string {
	if (a.v === 4) return formatV4(a.n).split('.').reverse().join('.') + '.in-addr.arpa';
	return a.n.toString(16).padStart(32, '0').split('').reverse().join('.') + '.ip6.arpa';
}

// ── 특수 용도 주소 (IANA Special-Purpose Address Registry) ──

type Special = { net: string; name: string; rfc: string; global: boolean | null };
const SPECIAL: Special[] = [
	{ net: '0.0.0.0/8', name: '“이 네트워크”', rfc: 'RFC 791', global: false },
	{ net: '0.0.0.0/32', name: '미지정 주소', rfc: 'RFC 1122', global: false },
	{ net: '10.0.0.0/8', name: '사설망', rfc: 'RFC 1918', global: false },
	{ net: '100.64.0.0/10', name: '통신사 공유 주소 (CGNAT)', rfc: 'RFC 6598', global: false },
	{ net: '127.0.0.0/8', name: '루프백', rfc: 'RFC 1122', global: false },
	{ net: '169.254.0.0/16', name: '링크 로컬 (APIPA)', rfc: 'RFC 3927', global: false },
	{ net: '172.16.0.0/12', name: '사설망', rfc: 'RFC 1918', global: false },
	{ net: '192.0.0.0/24', name: 'IETF 프로토콜 할당', rfc: 'RFC 6890', global: false },
	{ net: '192.0.0.9/32', name: 'PCP 애니캐스트', rfc: 'RFC 7723', global: true },
	{ net: '192.0.0.10/32', name: 'TURN 애니캐스트', rfc: 'RFC 8155', global: true },
	{ net: '192.0.2.0/24', name: '문서·예제용 (TEST-NET-1)', rfc: 'RFC 5737', global: false },
	{ net: '192.31.196.0/24', name: 'AS112-v4', rfc: 'RFC 7535', global: true },
	{ net: '192.52.193.0/24', name: 'AMT', rfc: 'RFC 7450', global: true },
	{ net: '192.88.99.0/24', name: '6to4 릴레이 애니캐스트 (폐지)', rfc: 'RFC 7526', global: null },
	{ net: '192.168.0.0/16', name: '사설망', rfc: 'RFC 1918', global: false },
	{ net: '192.175.48.0/24', name: 'AS112 직접 위임', rfc: 'RFC 7534', global: true },
	{ net: '198.18.0.0/15', name: '벤치마크 테스트', rfc: 'RFC 2544', global: false },
	{ net: '198.51.100.0/24', name: '문서·예제용 (TEST-NET-2)', rfc: 'RFC 5737', global: false },
	{ net: '203.0.113.0/24', name: '문서·예제용 (TEST-NET-3)', rfc: 'RFC 5737', global: false },
	{ net: '224.0.0.0/4', name: '멀티캐스트', rfc: 'RFC 5771', global: null },
	{ net: '240.0.0.0/4', name: '예약 (향후 사용)', rfc: 'RFC 1112', global: false },
	{ net: '255.255.255.255/32', name: '제한 브로드캐스트', rfc: 'RFC 919', global: false },

	{ net: '::/128', name: '미지정 주소', rfc: 'RFC 4291', global: false },
	{ net: '::1/128', name: '루프백', rfc: 'RFC 4291', global: false },
	{ net: '::ffff:0:0/96', name: 'IPv4 매핑 주소', rfc: 'RFC 4291', global: false },
	{ net: '64:ff9b::/96', name: 'NAT64 (IPv4 변환)', rfc: 'RFC 6052', global: true },
	{ net: '64:ff9b:1::/48', name: '로컬 NAT64', rfc: 'RFC 8215', global: false },
	{ net: '100::/64', name: '폐기용 (Discard-Only)', rfc: 'RFC 6666', global: false },
	{ net: '2001::/23', name: 'IETF 프로토콜 할당', rfc: 'RFC 2928', global: false },
	{ net: '2001::/32', name: 'Teredo', rfc: 'RFC 4380', global: null },
	{ net: '2001:1::1/128', name: 'PCP 애니캐스트', rfc: 'RFC 7723', global: true },
	{ net: '2001:1::2/128', name: 'TURN 애니캐스트', rfc: 'RFC 8155', global: true },
	{ net: '2001:2::/48', name: '벤치마크 테스트', rfc: 'RFC 5180', global: false },
	{ net: '2001:3::/32', name: 'AMT', rfc: 'RFC 7450', global: true },
	{ net: '2001:4:112::/48', name: 'AS112-v6', rfc: 'RFC 7535', global: true },
	{ net: '2001:10::/28', name: 'ORCHID (폐지)', rfc: 'RFC 4843', global: false },
	{ net: '2001:20::/28', name: 'ORCHIDv2', rfc: 'RFC 7343', global: true },
	{ net: '2001:30::/28', name: 'DRIP 엔티티 태그', rfc: 'RFC 9374', global: true },
	{ net: '2001:db8::/32', name: '문서·예제용', rfc: 'RFC 3849', global: false },
	{ net: '2002::/16', name: '6to4', rfc: 'RFC 3056', global: null },
	{ net: '2620:4f:8000::/48', name: 'AS112 직접 위임', rfc: 'RFC 7534', global: true },
	{ net: '3fff::/20', name: '문서·예제용', rfc: 'RFC 9637', global: false },
	{ net: '5f00::/16', name: 'SRv6 SID', rfc: 'RFC 9602', global: false },
	{ net: 'fc00::/7', name: '고유 로컬 주소 (ULA, 사설망)', rfc: 'RFC 4193', global: false },
	{ net: 'fe80::/10', name: '링크 로컬', rfc: 'RFC 4291', global: false },
	{ net: 'ff00::/8', name: '멀티캐스트', rfc: 'RFC 4291', global: null }
];
const SPECIAL_PARSED = SPECIAL.map((s) => ({ ...s, parsed: parseNet(s.net).net }));

export type Kind = { name: string; rfc: string; net: string; global: boolean | null };

/** 주소(또는 네트워크)를 가장 구체적으로 포함하는 특수 용도 블록. 없으면 공인 주소 */
export function classify(x: Net): Kind {
	// IPv4 매핑 주소(::ffff:a.b.c.d/96 이상)는 안에 든 IPv4 주소로 판단한다
	if (x.v === 6 && x.len >= 96 && x.n >> 32n === 0xffffn) {
		const inner = classify({ v: 4, n: x.n & 0xffffffffn, len: x.len - 96 });
		return { ...inner, name: `IPv4 매핑 주소 → ${inner.name}`, rfc: inner.rfc ? `RFC 4291 · ${inner.rfc}` : 'RFC 4291' };
	}
	let best: (typeof SPECIAL_PARSED)[number] | null = null;
	for (const s of SPECIAL_PARSED) {
		if (s.parsed.v === x.v && s.parsed.len <= x.len && contains(s.parsed, x.n) && (!best || s.parsed.len > best.parsed.len)) best = s;
	}
	if (best) return { name: best.name, rfc: best.rfc, net: best.net, global: best.global };
	// 어느 특수 블록에도 들지 않지만 안에 특수 블록을 품은 범위 (0.0.0.0/0, 172.16.0.0/11 …)는 한쪽으로 단정하지 않는다
	if (x.len < BITS[x.v]) {
		const inside = SPECIAL_PARSED.find((s) => s.parsed.v === x.v && s.parsed.len > x.len && contains(x, s.parsed.n));
		if (inside) return { name: `여러 용도가 섞인 범위 (${inside.net} ${inside.name} 등을 포함)`, rfc: '', net: '', global: null };
	}
	if (x.v === 6 && !contains(parseNet('2000::/3').net, x.n)) return { name: '아직 할당되지 않은 공간 (글로벌 유니캐스트는 2000::/3)', rfc: 'RFC 4291', net: '', global: null };
	return { name: '공인 주소 (인터넷 라우팅)', rfc: '', net: '', global: true };
}

// ── 네트워크 계산 ──

export const first = (x: Net) => x.n;
export const last = (x: Net) => x.n | hostMaskOf(x.v, x.len);
export const size = (x: Net) => 1n << BigInt(BITS[x.v] - x.len);
export const contains = (x: Net, n: bigint) => (n & maskOf(x.v, x.len)) === x.n;
export const netContains = (outer: Net, inner: Net) => outer.v === inner.v && outer.len <= inner.len && contains(outer, inner.n);

export type NetInfo = {
	net: Net;
	network: string;
	broadcast: string | null;
	firstHost: string;
	lastHost: string;
	total: bigint;
	usable: bigint;
	netmask: string;
	wildcard: string;
	kind: Kind;
	note?: string;
};

export function info(x: Net): NetInfo {
	const lo = first(x),
		hi = last(x),
		total = size(x);
	let fh = lo,
		lh = hi,
		usable = total,
		note: string | undefined;
	if (x.v === 4) {
		if (x.len <= 30) {
			fh = lo + 1n;
			lh = hi - 1n;
			usable = total - 2n;
		} else if (x.len === 31) note = '/31은 점대점 링크용으로 두 주소 모두 호스트에 씁니다 (RFC 3021)';
	} else {
		// IPv6에는 브로드캐스트가 없다. 첫 주소는 서브넷 라우터 애니캐스트(RFC 4291)
		if (x.len < 127) note = 'IPv6에는 브로드캐스트가 없습니다. 첫 주소는 서브넷 라우터 애니캐스트로 예약됩니다';
	}
	return {
		net: x,
		network: formatAddr(x.v, lo),
		broadcast: x.v === 4 && x.len <= 30 ? formatV4(hi) : null,
		firstHost: formatAddr(x.v, fh),
		lastHost: formatAddr(x.v, lh),
		total,
		usable,
		netmask: formatAddr(x.v, maskOf(x.v, x.len)),
		wildcard: formatAddr(x.v, hostMaskOf(x.v, x.len)),
		kind: classify(x),
		note
	};
}

/** 네트워크를 newLen 접두사의 서브넷으로 나눈다 (최대 limit개만) */
export function subnets(x: Net, newLen: number, limit = 1024): { list: Net[]; count: bigint } {
	if (newLen < x.len || newLen > BITS[x.v]) throw new IpError(`새 접두사는 /${x.len}~/${BITS[x.v]} 사이여야 합니다`);
	const count = 1n << BigInt(newLen - x.len);
	const step = 1n << BigInt(BITS[x.v] - newLen);
	const list: Net[] = [];
	for (let i = 0n; i < count && i < BigInt(limit); i++) list.push({ v: x.v, n: x.n + i * step, len: newLen });
	return { list, count };
}

/** 시작~끝 주소 범위를 덮는 최소 CIDR 목록 (Python summarize_address_range) */
export function rangeToCidrs(v: Ver, lo: bigint, hi: bigint): Net[] {
	if (lo > hi) throw new IpError('시작 주소가 끝 주소보다 큽니다');
	const out: Net[] = [];
	const B = BITS[v];
	while (lo <= hi) {
		// lo에서 시작할 수 있는 가장 큰 블록 (정렬 조건)
		let tz = 0;
		while (tz < B && ((lo >> BigInt(tz)) & 1n) === 0n) tz++;
		// 범위를 넘지 않도록 줄인다
		const span = hi - lo + 1n;
		let fit = 0;
		while (fit + 1 <= B && 1n << BigInt(fit + 1) <= span) fit++;
		const k = Math.min(tz, fit);
		out.push({ v, n: lo, len: B - k });
		lo += 1n << BigInt(k);
		if (lo > full(v)) break;
	}
	return out;
}

/** 겹치거나 이어지는 네트워크를 합친다 (Python collapse_addresses). 버전별로 따로 */
export function collapse(nets: Net[]): Net[] {
	const out: Net[] = [];
	for (const v of [4, 6] as Ver[]) {
		const ranges = nets
			.filter((x) => x.v === v)
			.map((x) => [first(x), last(x)] as [bigint, bigint])
			.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
		const merged: [bigint, bigint][] = [];
		for (const r of ranges) {
			const top = merged[merged.length - 1];
			if (top && r[0] <= top[1] + 1n) {
				if (r[1] > top[1]) top[1] = r[1];
			} else merged.push([r[0], r[1]]);
		}
		for (const [lo, hi] of merged) out.push(...rangeToCidrs(v, lo, hi));
	}
	return out;
}

/** outer에서 inner를 뺀 나머지 (Python address_exclude, 결과는 주소 순) */
export function exclude(outer: Net, inner: Net): Net[] {
	if (!netContains(outer, inner)) throw new IpError(`${formatNet(inner)}이 ${formatNet(outer)} 안에 있지 않습니다`);
	const out: Net[] = [];
	let cur = outer;
	while (cur.len < inner.len) {
		const half = cur.len + 1;
		const a: Net = { v: cur.v, n: cur.n, len: half };
		const b: Net = { v: cur.v, n: cur.n | (1n << BigInt(BITS[cur.v] - half)), len: half };
		if (netContains(a, inner)) {
			out.push(b);
			cur = a;
		} else {
			out.push(a);
			cur = b;
		}
	}
	return out.sort((x, y) => (x.n < y.n ? -1 : 1));
}

// ── 목록 입력 ──

export type Entry = { text: string; comment?: string; nets: Net[]; error?: string; hostBits?: boolean };

/** 한 줄에 하나: CIDR, 단일 주소, "시작-끝" 범위. 쉼표·공백 구분, # 주석 허용 */
export function parseList(text: string): Entry[] {
	const out: Entry[] = [];
	for (const raw of text.split(/[\n,]+/)) {
		const hash = raw.indexOf('#');
		const t = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
		const comment = hash >= 0 ? raw.slice(hash + 1).trim() || undefined : undefined;
		if (!t) continue;
		try {
			const dash = /^(\S+)\s*-\s*(\S+)$/.exec(t);
			if (dash && !t.includes('/')) {
				const a = parseAddr(dash[1]);
				let b: Addr;
				// 192.168.0.10-20 처럼 마지막 옥텟만 쓴 경우
				if (a.v === 4 && /^\d{1,3}$/.test(dash[2])) b = { v: 4, n: (a.n & ~255n) | BigInt(Number(dash[2])) };
				else b = parseAddr(dash[2]);
				if (a.v !== b.v) throw new IpError('범위의 양 끝 주소 버전이 다릅니다');
				out.push({ text: t, comment, nets: rangeToCidrs(a.v, a.n, b.n) });
			} else {
				const p = parseNet(t);
				out.push({ text: t, comment, nets: [p.net], hostBits: p.hostBits });
			}
		} catch (e) {
			out.push({ text: t, comment, nets: [], error: (e as Error).message });
		}
	}
	return out;
}

export function fmtCount(n: bigint): string {
	if (n < 1_000_000_000_000n) return n.toLocaleString('en-US');
	const exp = n.toString(2).length - 1;
	return (n & (n - 1n)) === 0n ? `2^${exp}` : `약 2^${exp}`;
}
