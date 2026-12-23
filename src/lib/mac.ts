// MAC 주소: 여러 표기 읽기·바꾸기, 비트 뜻(멀티캐스트·로컬 관리), 알려진 범위(VRRP·HSRP·IPv4/IPv6 멀티캐스트·Docker 브리지), EUI-64 와 IPv6 링크 로컬,
// 로컬 관리 MAC 만들기, IEEE 등록부(MA-L·MA-M·MA-S)로 제조사 찾기(src/lib/oui/ 의 29 조각 가운데 찾는 MAC 의 조각만 불러온다).
// 표기·EUI-64 는 Python netaddr 와, 링크 로컬은 Linux 커널이 만든 주소와, 제조사는 등록부 CSV 를 따로 읽은 Python 과 맞춘다 (tests/fixtures/mac)

export type Mac = { bytes: Uint8Array; eui64: boolean };

/** 읽기: aa:bb:cc:dd:ee:ff · aa-bb-… · aabb.ccdd.eeff(Cisco) · aabb-ccdd-eeff(화웨이·H3C) · aabbccddeeff · a:b:c:d:e:f(0 생략), 8바이트 EUI-64 도 */
export function parseMac(input: string): Mac | { error: string } {
	const s = input.trim();
	if (!s) return { error: '비었습니다' };
	let hex: string | null = null;
	let m: RegExpExecArray | null;
	if ((m = /^([0-9a-f]{1,2})([:-])([0-9a-f]{1,2})(?:\2([0-9a-f]{1,2})){4}(?:\2[0-9a-f]{1,2}){0,2}$/i.exec(s))) {
		const parts = s.split(m[2]);
		if (parts.length !== 6 && parts.length !== 8) return { error: `${parts.length}묶음 — MAC 은 6바이트(EUI-64 는 8)` };
		hex = parts.map((p) => p.padStart(2, '0')).join('');
	} else if (/^[0-9a-f]{4}([.-])[0-9a-f]{4}\1[0-9a-f]{4}(\1[0-9a-f]{4})?$/i.test(s)) hex = s.replace(/[.-]/g, '');
	else if (/^[0-9a-f]{6}[:-]?[0-9a-f]{6}$/i.test(s)) hex = s.replace(/[:-]/, '');
	else if (/^(0x)?[0-9a-f]{12}$|^[0-9a-f]{16}$/i.test(s)) hex = s.replace(/^0x/i, '');
	if (!hex) return { error: 'MAC 주소 꼴이 아닙니다' };
	const bytes = Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16)));
	return { bytes, eui64: bytes.length === 8 };
}

const hx = (b: number) => b.toString(16).padStart(2, '0');

export type MacFormats = { label: string; value: string; where: string }[];

export function formats(m: Mac): MacFormats {
	const h = [...m.bytes].map(hx);
	const plain = h.join('');
	const quads = plain.match(/.{4}/g)!;
	return [
		{ label: '콜론 (소문자)', value: h.join(':'), where: 'Linux ip link·macOS ifconfig·RFC 7042' },
		{ label: '콜론 (대문자)', value: h.join(':').toUpperCase(), where: '' },
		{ label: '하이픈 (대문자)', value: h.join('-').toUpperCase(), where: 'Windows ipconfig·getmac, IEEE' },
		{ label: '점 4자리 (Cisco)', value: quads.join('.'), where: 'Cisco IOS show mac address-table' },
		{ label: '하이픈 4자리', value: quads.join('-'), where: '화웨이·H3C display mac-address' },
		{ label: '구분 없음', value: plain, where: 'DB 저장·일부 장비' },
		{ label: 'PostgreSQL macaddr', value: m.eui64 ? h.join(':') : `${plain.slice(0, 6)}:${plain.slice(6)}`, where: 'netaddr mac_pgsql 꼴' }
	];
}

export type MacInfo = {
	multicast: boolean;
	broadcast: boolean;
	local: boolean;
	kind: string;
	notes: string[];
	oui: string;
};

/** 비트 뜻과 알려진 범위 */
export function inspect(m: Mac): MacInfo {
	const b = m.bytes;
	const multicast = (b[0] & 1) === 1;
	const local = (b[0] & 2) === 2;
	const broadcast = b.length === 6 && b.every((x) => x === 255);
	const notes: string[] = [];
	const p = (n: number) => [...b.slice(0, n)].map(hx).join(':');
	if (broadcast) notes.push('브로드캐스트 — 같은 L2 의 모든 장비');
	else if (p(3) === '01:00:5e' && !(b[3] & 0x80)) notes.push(`IPv4 멀티캐스트 (224.x.${b[4]}.${b[5]} 처럼 아래 23비트가 같은 그룹, 첫 바이트의 위 5비트는 MAC 에 없음)`);
	else if (p(2) === '33:33') notes.push(`IPv6 멀티캐스트 (ff02::…:${hx(b[2])}${hx(b[3])}:${hx(b[4])}${hx(b[5])} 의 아래 32비트)`);
	else if (p(5) === '00:00:5e:00:01') notes.push(`VRRP IPv4 가상 라우터 ${b[5]}번`);
	else if (p(5) === '00:00:5e:00:02') notes.push(`VRRP IPv6 가상 라우터 ${b[5]}번`);
	else if (p(5) === '00:00:0c:07:ac') notes.push(`HSRP v1 그룹 ${b[5]}`);
	else if (p(4) === '00:00:0c:9f' && (b[4] & 0xf0) === 0xf0) notes.push(`HSRP v2 그룹 ${((b[4] & 0x0f) << 8) | b[5]}`);
	else if (p(3) === '01:80:c2') notes.push('IEEE 802.1 예약 (STP·LLDP·LACP 등, 스위치가 넘기지 않음)');
	else if (p(3) === '01:00:0c') notes.push('Cisco 프로토콜 멀티캐스트 (CDP·VTP·PVST+)');
	if (b.length === 6 && b[0] === 0x02 && b[1] === 0x42) notes.push(`옛 Docker 브리지 꼴이면 컨테이너 IPv4 ${b[2]}.${b[3]}.${b[4]}.${b[5]} (02:42 + IPv4 4바이트). Docker 29 는 컨테이너마다 무작위 로컬 관리 주소를 줌`);
	if (b.length === 6 && local && !multicast) notes.push('로컬 관리 주소 — 휴대폰·Windows·macOS 의 「개인 Wi-Fi 주소(랜덤 MAC)」, VM·Docker 컨테이너·VPN 이 흔히 씀. 제조사를 알 수 없음');
	if (b.length === 6 && b.every((x) => x === 0)) notes.push('00:00:00:00:00:00 — 설정 안 된 값 (일부 VM·드라이버 오류)');
	const kind = broadcast ? '브로드캐스트' : multicast ? '멀티캐스트 (그룹)' : '유니캐스트 (장비 하나)';
	return { multicast, broadcast, local, kind, notes, oui: [...b.slice(0, 3)].map(hx).join('').toUpperCase() };
}

/** EUI-48 → 수정 EUI-64 (가운데 FFFE, U/L 비트 뒤집기) → fe80:: 링크 로컬 (RFC 4291 부록 A) */
export function eui64(m: Mac): { eui64: string; linkLocal: string; interfaceId: string } {
	const b = m.eui64 ? Uint8Array.from(m.bytes) : Uint8Array.from([m.bytes[0], m.bytes[1], m.bytes[2], 0xff, 0xfe, m.bytes[3], m.bytes[4], m.bytes[5]]);
	const raw = [...b].map(hx).join(':');
	b[0] ^= 0x02;
	const groups = [0, 2, 4, 6].map((i) => ((b[i] << 8) | b[i + 1]).toString(16));
	const iid = groups.join(':');
	return { eui64: raw, interfaceId: iid, linkLocal: compressV6(['fe80', '0', '0', '0', ...groups]) };
}

/** IPv6 를 RFC 5952 꼴로 (가장 긴 0 묶음 하나를 ::, 길이 같으면 앞의 것, 한 묶음은 줄이지 않음) */
function compressV6(g: string[]): string {
	let best = -1,
		len = 0;
	for (let i = 0; i < g.length; ) {
		if (g[i] !== '0') {
			i++;
			continue;
		}
		let j = i;
		while (j < g.length && g[j] === '0') j++;
		if (j - i > len && j - i > 1) {
			best = i;
			len = j - i;
		}
		i = j;
	}
	if (best < 0) return g.join(':');
	return (g.slice(0, best).join(':') + '::' + g.slice(best + len).join(':')).replace(/^:(?=::)|(?<=::):$/g, '') || '::';
}

/** 로컬 관리 유니캐스트 MAC (첫 바이트 x2·x6·xA·xE) 만들기. prefix 를 주면 그 바이트로 시작 */
export function randomMac(prefix: Uint8Array = new Uint8Array(0), rnd: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): Uint8Array {
	const b = rnd(6);
	b.set(prefix.slice(0, 6));
	if (!prefix.length) b[0] = (b[0] & 0xfc) | 0x02;
	return b;
}

export const macString = (b: Uint8Array, sep = ':') => [...b].map(hx).join(sep);

/** 글에서 MAC 주소 뽑기 (arp -a·ip neigh·show mac address-table·DHCP 로그 등) */
export function extractMacs(text: string): { raw: string; mac: Mac }[] {
	const out: { raw: string; mac: Mac }[] = [];
	const re = /(?<![0-9a-f:.-])([0-9a-f]{1,2}([:-])(?:[0-9a-f]{1,2}\2){4}[0-9a-f]{1,2}|[0-9a-f]{4}([.-])[0-9a-f]{4}\3[0-9a-f]{4})(?![0-9a-f:.-]*[0-9a-f])/gi;
	for (const m of text.matchAll(re)) {
		const r = parseMac(m[1]);
		if (!('error' in r)) out.push({ raw: m[1], mac: r });
	}
	return out;
}

// ── 제조사 ──
import { OUI_DATE, OUI_COUNT, STARTS, CHUNKS } from './oui/index.js';
type Table = Map<string, string>;
/** 불러온 조각들의 항목을 모은 표 (조각은 한 번만 불러온다) */
const table: Table = new Map();
const loading = new Map<number, Promise<void>>();
const done = new Set<number>();
const hexOf = (bytes: Uint8Array) => [...bytes.slice(0, 6)].map(hx).join('').toUpperCase();
/** MA-S 9자 → MA-M 7자 → MA-L 6자 */
const KEYS = [
	[9, 'MA-S'],
	[7, 'MA-M'],
	[6, 'MA-L']
] as const;

/** 접두사 글이 들어 있을 조각: 첫 접두사가 그 글보다 작거나 같은 마지막 조각 */
export function chunkOf(key: string): number {
	let lo = 0;
	let hi = STARTS.length - 1;
	while (lo < hi) {
		const m = (lo + hi + 1) >> 1;
		if (STARTS[m] <= key) lo = m;
		else hi = m - 1;
	}
	return lo;
}
const chunksFor = (bytes: Uint8Array) => [...new Set(KEYS.map(([n]) => chunkOf(hexOf(bytes).slice(0, n))))];

function load(i: number): Promise<void> {
	let p = loading.get(i);
	if (!p) {
		p = CHUNKS[i]().then((m) => {
			for (const l of m.default.split('\n')) {
				const t = l.indexOf('\t');
				table.set(l.slice(0, t), l.slice(t + 1));
			}
			done.add(i);
		});
		p.catch(() => loading.delete(i));
		loading.set(i, p);
	}
	return p;
}

/** 이 MAC 들을 찾는 데 드는 조각만 불러온다 (주지 않으면 전부: 등록부 전체 gzip 약 600KB, 조각 하나 8~24KB) */
export async function loadOui(macs?: Uint8Array[]) {
	const need = macs ? [...new Set(macs.flatMap(chunksFor))] : CHUNKS.map((_, i) => i);
	await Promise.all(need.map(load));
	return { map: table, date: OUI_DATE, count: OUI_COUNT, chunks: done.size, total: CHUNKS.length };
}

/** 이 MAC 의 조각을 다 불러왔는지 (아직이면 「등록부에 없음」이 아니라 기다림) */
export const ouiReady = (bytes: Uint8Array) => chunksFor(bytes).every((i) => done.has(i));

export type Vendor = { name: string; prefix: string; registry: 'MA-L' | 'MA-M' | 'MA-S' } | null;

/** 가장 긴 접두사 (MA-S 36비트 → MA-M 28비트 → MA-L 24비트) */
export function lookup(map: Table, bytes: Uint8Array): Vendor {
	const hex = hexOf(bytes);
	for (const [n, reg] of KEYS) {
		const v = map.get(hex.slice(0, n));
		if (v) return { name: v, prefix: hex.slice(0, n), registry: reg };
	}
	return null;
}

export const SAMPLE_ARP = `? (192.168.0.1) at 88:36:6c:aa:bb:01 on en0 ifscope [ethernet]
? (192.168.0.23) at 3c:22:fb:12:34:56 on en0 ifscope [ethernet]
? (192.168.0.40) at ba:9f:4e:01:02:03 on en0 ifscope [ethernet]
? (172.17.0.2) at 02:42:ac:11:00:02 on docker0 [ethernet]
? (224.0.0.251) at 1:0:5e:0:0:fb on en0 ifscope permanent [ethernet]
Vlan  Mac Address       Type        Ports
  10  0000.0c07.ac0a    DYNAMIC     Gi1/0/1`;
