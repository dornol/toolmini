/**
 * DNS-over-HTTPS(JSON) 조회. 브라우저는 UDP 53으로 직접 질의할 수 없어 공개 DoH 서비스를 쓴다.
 * → 조회한 도메인 이름은 선택한 서비스(Cloudflare/Google)로 전송된다.
 */

export const TYPES = {
	A: 1,
	NS: 2,
	CNAME: 5,
	SOA: 6,
	PTR: 12,
	MX: 15,
	TXT: 16,
	AAAA: 28,
	SRV: 33,
	DS: 43,
	DNSKEY: 48,
	HTTPS: 65,
	CAA: 257
} as const;
export type RType = keyof typeof TYPES;
const TYPE_NAME: Record<number, string> = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [v, k]));
export const typeName = (n: number) => TYPE_NAME[n] ?? `TYPE${n}`;

export const RCODE: Record<number, { name: string; desc: string }> = {
	0: { name: 'NOERROR', desc: '정상' },
	1: { name: 'FORMERR', desc: '질의 형식 오류' },
	2: { name: 'SERVFAIL', desc: '서버 실패 (권한 서버 응답 없음, DNSSEC 검증 실패 등)' },
	3: { name: 'NXDOMAIN', desc: '존재하지 않는 도메인' },
	4: { name: 'NOTIMP', desc: '지원하지 않는 질의' },
	5: { name: 'REFUSED', desc: '거부됨' }
};

export type Resolver = 'cloudflare' | 'google';
export const RESOLVERS: Record<Resolver, { label: string; url: (name: string, type: string, dnssec: boolean) => string }> = {
	cloudflare: {
		label: 'Cloudflare (1.1.1.1)',
		url: (n, t, d) => `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(n)}&type=${t}${d ? '&do=1' : ''}`
	},
	google: {
		label: 'Google (8.8.8.8)',
		url: (n, t, d) => `https://dns.google/resolve?name=${encodeURIComponent(n)}&type=${t}${d ? '&do=1' : ''}`
	}
};

export type RR = { name: string; type: string; ttl: number; data: string };
export type DnsResult = { status: number; ad: boolean; answers: RR[]; authority: RR[]; comment: string; ms: number };

/** "a" "b" (Cloudflare·dig 표시 형식) 와 ab (Google) 를 같은 값으로. \DDD 는 바이트라 모아서 UTF-8 로 푼다 (한글 TXT) */
export function txtValue(data: string): string {
	const s = data.trim();
	if (!s.startsWith('"')) return s;
	const bytes: number[] = [];
	const enc = new TextEncoder();
	const re = /"((?:[^"\\]|\\.)*)"/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(s)))
		for (const t of m[1].matchAll(/\\(\d{3})|\\([^])|([^\\]+)/g)) {
			if (t[1]) bytes.push(Number(t[1]) & 0xff);
			else bytes.push(...enc.encode(t[2] ?? t[3]));
		}
	return new TextDecoder().decode(new Uint8Array(bytes));
}

const stripDot = (s: string) => (s.length > 1 ? s.replace(/\.$/, '') : s);

function rr(x: { name: string; type: number; TTL: number; data: string }): RR {
	const type = typeName(x.type);
	let data = x.data;
	if (type === 'TXT') data = txtValue(data);
	else if (['CNAME', 'NS', 'PTR'].includes(type)) data = stripDot(data);
	else if (type === 'MX') data = data.replace(/\.$/, '');
	return { name: stripDot(x.name), type, ttl: x.TTL, data };
}

export async function query(resolver: Resolver, name: string, type: string, dnssec = true, signal?: AbortSignal): Promise<DnsResult> {
	const t = performance.now();
	let res: Response;
	try {
		res = await fetch(RESOLVERS[resolver].url(name, type, dnssec), { headers: { accept: 'application/dns-json' }, signal });
	} catch (e) {
		if ((e as Error).name === 'AbortError') throw e;
		throw new Error(`${RESOLVERS[resolver].label}에 연결할 수 없습니다 (네트워크·광고 차단기·방화벽 확인)`);
	}
	if (!res.ok) throw new Error(`${RESOLVERS[resolver].label} 응답 오류 HTTP ${res.status}`);
	const j = await res.json();
	return {
		status: j.Status,
		ad: !!j.AD,
		answers: (j.Answer ?? []).map(rr),
		authority: (j.Authority ?? []).map(rr),
		comment: Array.isArray(j.Comment) ? j.Comment.join(' ') : (j.Comment ?? ''),
		ms: performance.now() - t
	};
}

// ── 입력 정규화 ───────────────────────────────

export function isIPv4(s: string) {
	// 앞자리 0(01.2.3.4)은 8진수로 읽는 구현이 있어 Python ipaddress 처럼 받지 않는다
	return /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(s);
}

export function expandIPv6(s: string): string | null {
	// 끝이 IPv4 꼴(::ffff:192.0.2.1)이면 16진 두 묶음으로
	const v4 = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
	if (v4) {
		if (!isIPv4(v4[2])) return null;
		const b = v4[2].split('.').map(Number);
		s = v4[1] + ((b[0] << 8) | b[1]).toString(16) + ':' + ((b[2] << 8) | b[3]).toString(16);
	}
	if (!/^[0-9a-f:]+$/i.test(s) || !s.includes(':')) return null;
	const halves = s.split('::');
	if (halves.length > 2) return null;
	const head = halves[0] ? halves[0].split(':') : [];
	const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
	const missing = 8 - head.length - tail.length;
	if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
	const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
	if (groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
	return groups.map((g) => g.toLowerCase().padStart(4, '0')).join('');
}

/** IP → 역방향 조회 이름 (in-addr.arpa / ip6.arpa) */
export function ptrName(ip: string): string | null {
	if (isIPv4(ip)) return ip.split('.').reverse().join('.') + '.in-addr.arpa';
	const hex = expandIPv6(ip);
	return hex ? [...hex].reverse().join('.') + '.ip6.arpa' : null;
}

/** URL·이메일·공백을 걷어내고, 한글 도메인은 퓨니코드로 */
export function normalizeDomain(input: string): { ok: true; name: string; unicode: string } | { ok: false; error: string } {
	let s = input.trim();
	if (!s) return { ok: false, error: '도메인을 입력하세요' };
	s = s.replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '');
	if (s.includes('@')) s = s.split('@').pop()!;
	s = s.replace(/:\d+$/, '').replace(/\.$/, '');
	if (isIPv4(s) || expandIPv6(s)) return { ok: true, name: s, unicode: s };
	try {
		const host = new URL(`http://${s}`).hostname;
		if (!/^[a-z0-9_.-]+$/i.test(host) || !host.includes('.') && host !== 'localhost') throw new Error();
		return { ok: true, name: host, unicode: s.toLowerCase() };
	} catch {
		return { ok: false, error: '올바른 도메인이 아닙니다' };
	}
}

// ── 이메일 인증 레코드 해석 ─────────────────────

export type SpfInfo = { record: string; all: string | null; redirect: string | null; lookups: number; mechanisms: string[]; warnings: string[] };

export function parseSpf(records: string[]): SpfInfo | null {
	const spf = records.filter((r) => /^v=spf1(\s|$)/i.test(r));
	if (!spf.length) return null;
	const record = spf[0];
	const mechanisms = record.split(/\s+/).slice(1).filter(Boolean);
	const warnings: string[] = [];
	if (spf.length > 1) warnings.push('SPF 레코드가 여러 개입니다 — 규격상 오류(permerror)로 처리됩니다');
	// DNS 조회를 일으키는 메커니즘 (RFC 7208 10.1: 10회 제한)
	const lookups = mechanisms.filter((m) => /^[+?~-]?(include:|a(:|\/|$)|mx(:|\/|$)|ptr|exists:|redirect=)/i.test(m)).length;
	if (lookups > 10) warnings.push(`DNS 조회 메커니즘이 ${lookups}개입니다 — 10개를 넘으면 permerror (include 안쪽까지 합산)`);
	const allM = mechanisms.find((m) => /^[+?~-]?all$/i.test(m));
	const all = allM ?? null;
	if (!allM && !mechanisms.some((m) => /^redirect=/i.test(m))) warnings.push('all 메커니즘이 없습니다 — 끝에 ~all 또는 -all을 두세요');
	if (allM && /^\+?all$/i.test(allM)) warnings.push('+all은 누구나 이 도메인으로 메일을 보낼 수 있게 허용합니다');
	if (mechanisms.some((m) => /^[+?~-]?ptr/i.test(m))) warnings.push('ptr 메커니즘은 사용하지 않는 것이 권장됩니다 (RFC 7208)');
	const redirect = mechanisms.find((m) => /^redirect=/i.test(m))?.slice(9) ?? null;
	return { record, all, redirect, lookups, mechanisms, warnings };
}

export const SPF_ALL: Record<string, string> = {
	'-all': '그 외 서버는 거부 (권장)',
	'~all': '그 외 서버는 의심 표시 (softfail)',
	'?all': '판단 안 함 (neutral)',
	'+all': '모두 허용 (위험)',
	all: '모두 허용 (위험)'
};

export type DmarcInfo = { record: string; tags: Record<string, string>; warnings: string[] };

export function parseDmarc(records: string[]): DmarcInfo | null {
	const rec = records.find((r) => /^v=DMARC1\s*(;|$)/i.test(r));
	if (!rec) return null;
	const tags: Record<string, string> = {};
	for (const part of rec.split(';')) {
		const [k, ...v] = part.split('=');
		if (k.trim()) tags[k.trim().toLowerCase()] = v.join('=').trim();
	}
	const warnings: string[] = [];
	if (!tags.p) warnings.push('p 태그(정책)가 없습니다 — RFC 9989(DMARCbis)는 none 으로 보지만, 이전 규격(RFC 7489)을 따르는 수신 서버는 레코드를 무시합니다');
	else if (tags.p === 'none') warnings.push('p=none은 모니터링만 하고 위조 메일을 막지 않습니다');
	if (!tags.rua) warnings.push('rua(집계 보고서 주소)가 없어 결과를 받아볼 수 없습니다');
	if (tags.pct && tags.pct !== '100') warnings.push(`pct=${tags.pct} — 일부 메일에만 정책이 적용됩니다. pct 는 RFC 9989(DMARCbis)에서 빠졌습니다 (시험 중이면 t=y)`);
	else if (tags.pct) warnings.push('pct 는 RFC 9989(DMARCbis)에서 빠진 태그라 지워도 됩니다 (100 은 기본값)');
	return { record: rec, tags, warnings };
}

export const DMARC_POLICY: Record<string, string> = { none: '모니터링만', quarantine: '스팸함으로 격리', reject: '거부' };

/** DKIM p= 공개키(SPKI DER 또는 RFC 6376 이 적은 PKCS#1 RSAPublicKey, base64)에서 RSA 키 길이를 추정 */
export function dkimKeyBits(record: string): { alg: string; bits: number | null; revoked: boolean } {
	const tags: Record<string, string> = {};
	for (const part of record.split(';')) {
		const [k, ...v] = part.split('=');
		if (k.trim()) tags[k.trim().toLowerCase()] = v.join('=').replace(/\s/g, '');
	}
	const alg = (tags.k || 'rsa').toLowerCase();
	if (!tags.p) return { alg, bits: null, revoked: true };
	if (alg === 'ed25519') return { alg, bits: 256, revoked: false };
	try {
		const der = Uint8Array.from(atob(tags.p), (c) => c.charCodeAt(0));
		// SPKI 안의 RSAPublicKey modulus INTEGER를 찾는다: 30 .. 02 len modulus
		let i = 0;
		const readLen = () => {
			let len = der[i++];
			if (len & 0x80) {
				const n = len & 0x7f;
				len = 0;
				for (let k = 0; k < n; k++) len = (len << 8) | der[i++];
			}
			return len;
		};
		const enter = (tag: number) => {
			if (der[i++] !== tag) throw new Error();
			return readLen();
		};
		enter(0x30); // SPKI 또는 RSAPublicKey
		if (der[i] === 0x30) {
			const algLen = enter(0x30);
			i += algLen; // AlgorithmIdentifier 건너뜀
			enter(0x03); // BIT STRING
			i++; // unused bits
			enter(0x30); // RSAPublicKey
		}
		let modLen = enter(0x02);
		while (der[i] === 0 && modLen > 0) {
			i++;
			modLen--;
		}
		return { alg, bits: modLen * 8, revoked: false };
	} catch {
		return { alg, bits: null, revoked: false };
	}
}

export const COMMON_DKIM_SELECTORS = ['google', 'selector1', 'selector2', 'default', 'k1', 's1', 's2', 'dkim', 'mail', 'smtp', 'mx'];
