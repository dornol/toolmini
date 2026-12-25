// SSH 키 분석: 공개키(OpenSSH 한 줄·RFC4716·PuTTY), authorized_keys(옵션 풀이·중복·약한 키), known_hosts(해시 줄 찾기),
// 개인키 형식(OpenSSH·PKCS#1·SEC1·PKCS#8·PuTTY .ppk) 판별, 암호 여부, 지문(ssh-keygen -l 과 같은 SHA256·MD5), 공개키와 짝 맞추기,
// "invalid format" 의 흔한 원인(CRLF·끝 줄바꿈·들여쓰기·잘림) 짚기. 개인키는 브라우저 밖으로 나가지 않는다.
import { sha256 } from '@noble/hashes/sha2.js';
import { md5, sha1 } from '@noble/hashes/legacy.js';
import { hmac } from '@noble/hashes/hmac.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import * as A from './asn1';

// ── 기본 ──
const enc = new TextEncoder();
const dec = new TextDecoder();
export function b64decode(s: string): Uint8Array {
	const t = s.replace(/\s+/g, '');
	if (!/^[A-Za-z0-9+/]*={0,2}$/.test(t) || t.length % 4 === 1) throw new Error('base64 가 아닌 글자가 있습니다');
	const bin = atob(t.padEnd(Math.ceil(t.length / 4) * 4, '='));
	return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
export const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

/** SSH 와이어 형식 (uint32 길이 + 바이트) 읽기 */
export class Reader {
	p = 0;
	constructor(public b: Uint8Array) {}
	u32() {
		if (this.p + 4 > this.b.length) throw new Error('데이터가 잘렸습니다');
		const v = ((this.b[this.p] << 24) >>> 0) + (this.b[this.p + 1] << 16) + (this.b[this.p + 2] << 8) + this.b[this.p + 3];
		this.p += 4;
		return v;
	}
	bytes() {
		const n = this.u32();
		if (this.p + n > this.b.length) throw new Error('데이터가 잘렸습니다');
		const v = this.b.subarray(this.p, this.p + n);
		this.p += n;
		return v;
	}
	str() {
		return dec.decode(this.bytes());
	}
	get done() {
		return this.p >= this.b.length;
	}
}
function wire(...parts: (string | Uint8Array)[]): Uint8Array {
	const bs = parts.map((p) => (typeof p === 'string' ? enc.encode(p) : p));
	const out = new Uint8Array(bs.reduce((a, b) => a + 4 + b.length, 0));
	let o = 0;
	for (const b of bs) {
		new DataView(out.buffer).setUint32(o, b.length);
		out.set(b, o + 4);
		o += 4 + b.length;
	}
	return out;
}
/** mpint: 최상위 비트가 1 이면 앞에 0x00 */
const mpint = (b: Uint8Array) => {
	let i = 0;
	while (i < b.length - 1 && b[i] === 0) i++;
	const t = b.subarray(i);
	return t[0] & 0x80 ? Uint8Array.of(0, ...t) : t;
};
const bitLen = (b: Uint8Array) => {
	let i = 0;
	while (i < b.length && b[i] === 0) i++;
	if (i === b.length) return 0;
	return (b.length - i - 1) * 8 + (32 - Math.clz32(b[i]));
};

// ── 공개키 ──
export type PubKey = {
	type: string;
	/** 사람이 읽는 이름: RSA 2048, ECDSA P-256, Ed25519 */
	label: string;
	bits: number;
	blob: Uint8Array;
	sha256: string;
	md5: string;
	comment?: string;
	weak?: { level: 'error' | 'warning'; why: string };
	cert?: { keyId: string; principals: string[]; validBefore: string; serial: string };
};
const CURVE: Record<string, [string, number]> = { nistp256: ['P-256', 256], nistp384: ['P-384', 384], nistp521: ['P-521', 521] };

export function fingerprint(blob: Uint8Array) {
	return {
		sha256: 'SHA256:' + b64(sha256(blob)).replace(/=+$/, ''),
		md5: 'MD5:' + [...md5(blob)].map((x) => x.toString(16).padStart(2, '0')).join(':')
	};
}

export function pubFromBlob(blob: Uint8Array, comment?: string): PubKey {
	const r = new Reader(blob);
	const type = r.str();
	let label = type,
		bits = 0;
	let cert: PubKey['cert'];
	const base = type.replace(/-cert-v01@openssh\.com$/, '');
	if (type !== base) r.bytes(); // nonce
	if (base === 'ssh-rsa') {
		const e = r.bytes();
		const n = r.bytes();
		void e;
		bits = bitLen(n);
		label = `RSA ${bits}`;
	} else if (base.startsWith('ecdsa-sha2-') || base.startsWith('sk-ecdsa-sha2-')) {
		const curve = r.str();
		r.bytes();
		[label, bits] = CURVE[curve] ? [`ECDSA ${CURVE[curve][0]}`, CURVE[curve][1]] : [`ECDSA ${curve}`, 0];
		if (base.startsWith('sk-')) ((label += ' (보안 키 FIDO)'), r.str());
	} else if (base === 'ssh-ed25519' || base === 'sk-ssh-ed25519@openssh.com') {
		const k = r.bytes();
		if (k.length !== 32) throw new Error('Ed25519 공개키 길이가 32바이트가 아닙니다');
		bits = 256;
		label = base.startsWith('sk-') ? 'Ed25519 (보안 키 FIDO)' : 'Ed25519';
		if (base.startsWith('sk-')) r.str();
	} else if (base === 'ssh-dss') {
		const p = r.bytes();
		bits = bitLen(p);
		label = `DSA ${bits}`;
	} else throw new Error(`모르는 키 종류: ${type}`);
	if (type !== base) {
		const serial = r.b.subarray(r.p, r.p + 8);
		r.p += 8;
		r.u32(); // type
		const keyId = r.str();
		const pr = new Reader(r.bytes());
		const principals: string[] = [];
		while (!pr.done) principals.push(pr.str());
		r.p += 8;
		const vb = new DataView(r.b.buffer, r.b.byteOffset + r.p, 8).getBigUint64(0);
		r.p += 8;
		cert = { keyId, principals, serial: A.hex(serial), validBefore: vb === 0xffffffffffffffffn ? '무기한' : new Date(Number(vb) * 1000).toISOString() };
		label += ' 인증서';
	}
	const fp = fingerprint(blob);
	const weak: PubKey['weak'] =
		base === 'ssh-dss'
			? { level: 'error', why: 'DSA 키는 OpenSSH 7.0 부터 기본으로 막혔고 10.0 에서 지원이 빠졌습니다' }
			: base === 'ssh-rsa' && bits < 1024
				? { level: 'error', why: `RSA ${bits}비트: OpenSSH 9.1 부터 1024비트 미만은 거부합니다 (RequiredRSASize)` }
				: base === 'ssh-rsa' && bits < 2048
					? { level: 'warning', why: `RSA ${bits}비트는 약합니다. Ed25519 나 RSA 3072 이상으로 바꾸세요` }
					: undefined;
	return { type, label, bits, blob, ...fp, comment, weak, cert };
}

/** "ssh-ed25519 AAAA… 주석" 한 줄 */
export function parsePubLine(line: string): PubKey {
	const m = /^(\S+)\s+(\S+)(?:\s+(.*))?$/.exec(line.trim());
	if (!m) throw new Error('"종류 base64 주석" 형식이 아닙니다');
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(m[2])) throw new Error('키 부분이 base64 가 아닙니다 (복사하다 잘렸거나 글자가 섞임)');
	const blob = b64decode(m[2]);
	const k = pubFromBlob(blob, m[3]?.trim() || undefined);
	if (k.type !== m[1]) throw new Error(`줄 앞의 종류(${m[1]})와 키 안의 종류(${k.type})가 다릅니다`);
	return k;
}

/** RFC4716(---- BEGIN SSH2 PUBLIC KEY ----, PuTTY·ssh-keygen -e) → 공개키 */
export function parseRfc4716(text: string): PubKey {
	const body = /---- BEGIN SSH2 PUBLIC KEY ----([\s\S]*?)---- END SSH2 PUBLIC KEY ----/.exec(text);
	if (!body) throw new Error('SSH2 PUBLIC KEY 블록이 없습니다');
	const lines = body[1].replace(/\\\r?\n/g, '').split(/\r?\n/);
	let comment: string | undefined;
	const data: string[] = [];
	for (const l of lines) {
		const h = /^([\w-]+):\s*(.*)$/.exec(l);
		if (h) {
			if (/^comment$/i.test(h[1])) comment = h[2].replace(/^"(.*)"$/, '$1');
		} else if (l.trim()) data.push(l.trim());
	}
	return pubFromBlob(b64decode(data.join('')), comment);
}

export const toOpenSshLine = (k: PubKey) => `${k.type} ${b64(k.blob)}${k.comment ? ' ' + k.comment : ''}`;

// ── authorized_keys ──
export type AuthOption = { name: string; value?: string; note: string; level?: 'info' | 'warning' };
export type AuthLine = { n: number; raw: string; options: AuthOption[]; key?: PubKey; error?: string; dupOf?: number };

const OPT_NOTE: Record<string, string> = {
	command: '이 키로는 이 명령만 실행됩니다 (ssh 뒤에 적은 명령은 SSH_ORIGINAL_COMMAND 로 넘어감)',
	from: '이 주소에서 접속할 때만 이 키를 받습니다 (! 는 제외)',
	restrict: '포워딩·에이전트·X11·pty 를 모두 막습니다 (뒤에 적은 것만 다시 허용)',
	'no-port-forwarding': '포트 포워딩(-L·-R·-D) 금지',
	'no-agent-forwarding': '에이전트 포워딩(-A) 금지',
	'no-X11-forwarding': 'X11 포워딩 금지',
	'no-pty': '터미널(pty) 금지 — 대화형 셸이 안 열림',
	'no-user-rc': '~/.ssh/rc 실행 안 함',
	pty: 'restrict 뒤에 터미널만 다시 허용',
	'port-forwarding': 'restrict 뒤에 포트 포워딩 다시 허용',
	'agent-forwarding': 'restrict 뒤에 에이전트 포워딩 다시 허용',
	'expiry-time': '이 시각이 지나면 이 키를 받지 않습니다',
	environment: '환경 변수 설정 (sshd 의 PermitUserEnvironment 가 켜져 있어야 함)',
	permitopen: '-L 로 열 수 있는 대상을 이것으로 제한',
	permitlisten: '-R 로 열 수 있는 포트를 이것으로 제한',
	principals: '인증서의 principal 이 이 중 하나여야 함',
	tunnel: 'tun 장치 번호 강제',
	'cert-authority': '이 줄은 사용자 인증서를 서명한 CA 키입니다 (이 CA 가 서명한 인증서를 받음)',
	'no-touch-required': '보안 키(FIDO)를 건드리지 않아도 됨',
	'verify-required': '보안 키 PIN 확인 필요'
};

function splitOptions(s: string): { opts: string; rest: string } {
	// 옵션은 따옴표 밖의 첫 공백까지
	let q = false;
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (c === '\\' && q) i++;
		else if (c === '"') q = !q;
		else if (!q && /\s/.test(c)) return { opts: s.slice(0, i), rest: s.slice(i).trim() };
	}
	return { opts: s, rest: '' };
}
function parseOptions(s: string): AuthOption[] {
	const out: AuthOption[] = [];
	// 낱말 첫 글자에서만 시작한다: 이어지는 부분은 어디서 시작하든 같아 결과는 같고, 쉼표 없는 긴 낱말(키 값만 붙여 넣은 줄)에서 자리마다 끝까지 훑지 않는다
	const re = /(?<![A-Za-z-])([A-Za-z-]+)(?:="((?:[^"\\]|\\.)*)")?(?:,|$)/g;
	for (const m of s.matchAll(re)) {
		if (!m[1]) continue;
		const name = m[1];
		const value = m[2];
		let note = OPT_NOTE[name] ?? '모르는 옵션 (sshd 가 이 줄 전체를 무시할 수 있음)';
		let level: AuthOption['level'];
		if (name === 'expiry-time' && value) {
			const d = /^(\d{4})(\d\d)(\d\d)(?:(\d\d)(\d\d)(\d\d)?)?Z?$/.exec(value);
			if (d) {
				const t = Date.UTC(+d[1], +d[2] - 1, +d[3], +(d[4] ?? 0), +(d[5] ?? 0));
				note += ` (${d[1]}-${d[2]}-${d[3]})`;
				if (t < Date.now()) ((note += ' — 이미 지났습니다'), (level = 'warning'));
			}
		}
		if (!OPT_NOTE[name]) level = 'warning';
		out.push({ name, value, note, level });
	}
	return out;
}

const KEYTYPE = /^(ssh-(rsa|dss|ed25519)|ecdsa-sha2-nistp\d+|sk-(ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com|[\w.@-]+-cert-v01@openssh\.com)$/;

export function parseAuthorizedKeys(text: string): AuthLine[] {
	const out: AuthLine[] = [];
	const seen = new Map<string, number>();
	text.split(/\r?\n/).forEach((raw, i) => {
		const t = raw.trim();
		if (!t || t.startsWith('#')) return;
		const line: AuthLine = { n: i + 1, raw, options: [] };
		let rest = t;
		const first = t.split(/\s+/)[0];
		if (!KEYTYPE.test(first)) {
			const sp = splitOptions(t);
			line.options = parseOptions(sp.opts);
			rest = sp.rest;
		}
		try {
			line.key = parsePubLine(rest);
			const prev = seen.get(line.key.sha256);
			if (prev) line.dupOf = prev;
			else seen.set(line.key.sha256, line.n);
		} catch (e) {
			line.error = (e as Error).message;
		}
		out.push(line);
	});
	return out;
}

// ── known_hosts ──
export type KnownHost = { n: number; marker?: '@cert-authority' | '@revoked'; hosts: string[]; hashed: boolean; key?: PubKey; error?: string; raw: string };
export function parseKnownHosts(text: string): KnownHost[] {
	const out: KnownHost[] = [];
	text.split(/\r?\n/).forEach((raw, i) => {
		const t = raw.trim();
		if (!t || t.startsWith('#')) return;
		const parts = t.split(/\s+/);
		let marker: KnownHost['marker'];
		if (parts[0] === '@cert-authority' || parts[0] === '@revoked') marker = parts.shift() as KnownHost['marker'];
		const hostField = parts.shift() ?? '';
		const kh: KnownHost = { n: i + 1, marker, hosts: hostField.split(','), hashed: hostField.startsWith('|1|'), raw };
		try {
			kh.key = parsePubLine(parts.join(' '));
		} catch (e) {
			kh.error = (e as Error).message;
		}
		out.push(kh);
	});
	return out;
}
/** ssh 가 known_hosts 에서 찾는 이름: 포트 22 면 host, 아니면 [host]:port */
export const knownHostName = (host: string, port = 22) => (port === 22 ? host : `[${host}]:${port}`);
/** 해시된 항목(|1|salt|hash)이 이 호스트 이름인지 (HMAC-SHA1) */
export function hashedMatches(entry: string, name: string): boolean {
	const m = /^\|1\|([^|]+)\|([^|]+)$/.exec(entry);
	if (!m) return false;
	return b64(hmac(sha1, b64decode(m[1]), enc.encode(name))) === m[2];
}
function globMatch(pat: string, s: string): boolean {
	const re = new RegExp('^' + pat.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
	return re.test(s);
}
/** known_hosts 에서 이 호스트에 맞는 줄 (ssh-keygen -F 처럼) */
export function lookupKnownHost(list: KnownHost[], host: string, port = 22): KnownHost[] {
	const name = knownHostName(host, port);
	return list.filter((k) => {
		let hit = false;
		for (const h of k.hosts) {
			if (h.startsWith('|1|')) hit ||= hashedMatches(h, name);
			else if (h.startsWith('!')) {
				if (globMatch(h.slice(1), name)) return false;
			} else hit ||= globMatch(h, name);
		}
		return hit;
	});
}

// ── 개인키 ──
export type PrivFormat = 'openssh' | 'pkcs1-rsa' | 'sec1-ec' | 'pkcs8' | 'pkcs8-encrypted' | 'dsa' | 'putty' | 'public' | 'unknown';
export type Problem = { level: 'error' | 'warning' | 'info'; title: string; detail: string; fix?: string };
export type PrivReport = {
	format: PrivFormat;
	formatLabel: string;
	encrypted: boolean;
	cipher?: string;
	kdf?: string;
	rounds?: number;
	pub?: PubKey;
	comment?: string;
	problems: Problem[];
	/** 붙여 넣은 공개키와 짝이 맞나 */
	pair?: { pub: PubKey; match: boolean };
};

const OID: Record<string, string> = { '1.2.840.113549.1.1.1': 'rsa', '1.2.840.10045.2.1': 'ec', '1.3.101.112': 'ed25519', '1.2.840.10040.4.1': 'dsa' };
const CURVE_OID: Record<string, string> = { '1.2.840.10045.3.1.7': 'nistp256', '1.3.132.0.34': 'nistp384', '1.3.132.0.35': 'nistp521' };

function pemBlocks(text: string): { label: string; headers: Record<string, string>; body: string; start: number }[] {
	const out: { label: string; headers: Record<string, string>; body: string; start: number }[] = [];
	for (const m of text.matchAll(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END ([A-Z0-9 ]+)-----/g)) {
		const headers: Record<string, string> = {};
		const body: string[] = [];
		for (const l of m[2].split(/\r?\n/)) {
			const h = /^\s*([\w-]+):\s*(.*)$/.exec(l);
			if (h) headers[h[1]] = h[2].trim();
			else if (l.trim()) body.push(l.trim());
		}
		out.push({ label: m[1], headers, body: body.join(''), start: m.index! });
	}
	return out;
}

function rsaPubFromPkcs1(der: Uint8Array): PubKey {
	const seq = A.kids(A.parseAll(der));
	const n = A.uintBytes(seq[1]);
	const e = A.uintBytes(seq[2]);
	return pubFromBlob(wire('ssh-rsa', mpint(e), mpint(n)));
}
function ecPubFromSec1(der: Uint8Array, curveHint?: string): PubKey | undefined {
	const seq = A.kids(A.parseAll(der));
	const params = seq.find((x) => A.isCtx(x, 0));
	const pubNode = seq.find((x) => A.isCtx(x, 1));
	const curve = (params && CURVE_OID[A.oid(A.kids(params)[0])]) || curveHint;
	if (!pubNode || !curve) return;
	const bits = A.content(A.kids(pubNode)[0]).subarray(1); // BIT STRING 의 앞 0바이트(unused bits) 빼기
	return pubFromBlob(wire(`ecdsa-sha2-${curve}`, curve, bits));
}

/** 붙여 넣은 글 안의 개인키를 분석. 공개키 줄이 함께 있으면 짝을 맞춘다 */
export function analyzePrivate(text: string): PrivReport {
	const problems: Problem[] = [];
	const r: PrivReport = { format: 'unknown', formatLabel: '알 수 없음', encrypted: false, problems };
	// 흔한 붙여 넣기 문제
	if (/\r\n/.test(text)) problems.push({ level: 'warning', title: '줄바꿈이 CRLF(윈도)', detail: '윈도에서 만든·복사한 키입니다. 오래된 OpenSSH 나 일부 라이브러리(JSch 등)는 "invalid format" 으로 읽지 못합니다.', fix: "dos2unix id_ed25519   # 또는 sed -i 's/\\r$//' id_ed25519" });
	if (/-----END [A-Z ]+-----$/.test(text.replace(/(?<![ \t])[ \t]+$/, '')) && !/\n$/.test(text)) problems.push({ level: 'warning', title: '마지막 줄바꿈이 없음', detail: 'OpenSSH 8.x 이하 등은 키 파일 끝에 줄바꿈이 없으면 "Load key …: invalid format" 을 냅니다. 환경 변수·CI 시크릿에서 꺼낸 키에 흔합니다.', fix: 'echo >> id_ed25519   # CI: echo "$SSH_KEY" > key (printf %s 는 줄바꿈이 빠짐)' });
	if (/^[ \t]+-----BEGIN/m.test(text) || /\n[ \t]+[A-Za-z0-9+/]{20,}/.test(text)) problems.push({ level: 'warning', title: '줄 앞에 공백(들여쓰기)', detail: 'YAML·코드에서 복사하면서 들여쓰기가 들어갔습니다. 키 파일은 줄 앞에 공백이 없어야 합니다.' });
	if (/-----BEGIN [A-Z ]+-----[^\n\r]+-----END/.test(text)) problems.push({ level: 'error', title: '키가 한 줄로 붙어 있음', detail: '줄바꿈이 공백으로 바뀌었습니다 (환경 변수·웹 폼에 넣었다 꺼낸 경우). BEGIN·END 줄과 본문은 각각 따로 줄이어야 합니다.', fix: '원본 파일을 다시 복사하거나, CI 시크릿은 base64 로 넣고 base64 -d 로 꺼내세요' });
	const begins = [...text.matchAll(/-----BEGIN ([A-Z0-9 ]+)-----/g)].map((m) => m[1]);
	const ends = [...text.matchAll(/-----END ([A-Z0-9 ]+)-----/g)].map((m) => m[1]);
	if (begins.length > ends.length) problems.push({ level: 'error', title: 'END 줄이 없음 (잘림)', detail: `BEGIN ${begins[0]} 은 있는데 END 줄이 없습니다. 복사하다 뒤가 잘렸습니다.` });
	for (let i = 0; i < Math.min(begins.length, ends.length); i++) if (begins[i] !== ends[i]) problems.push({ level: 'error', title: 'BEGIN 과 END 이름이 다름', detail: `BEGIN ${begins[i]} / END ${ends[i]}` });

	// 함께 붙인 공개키
	const pubLine = text.split(/\r?\n/).find((l) => KEYTYPE.test(l.trim().split(/\s+/)[0] ?? ''));
	let pairPub: PubKey | undefined;
	try {
		if (pubLine) pairPub = parsePubLine(pubLine);
	} catch {
		/* 무시 */
	}

	try {
		if (/^PuTTY-User-Key-File-(\d+):/m.test(text)) {
			const v = /^PuTTY-User-Key-File-(\d+):\s*(\S+)/m.exec(text)!;
			const head = (k: string) => new RegExp(`^${k}:\\s*(.*)$`, 'm').exec(text)?.[1]?.trim();
			const nPub = +(head('Public-Lines') ?? 0);
			const lines = text.split(/\r?\n/);
			const at = lines.findIndex((l) => /^Public-Lines:/.test(l));
			r.format = 'putty';
			r.formatLabel = `PuTTY .ppk (버전 ${v[1]})`;
			r.cipher = head('Encryption');
			r.encrypted = !!r.cipher && r.cipher !== 'none';
			r.kdf = head('Key-Derivation');
			r.comment = head('Comment');
			r.pub = pubFromBlob(b64decode(lines.slice(at + 1, at + 1 + nPub).join('')), r.comment);
			problems.push({ level: 'error', title: 'OpenSSH 는 .ppk 를 읽지 못함', detail: 'PuTTY 전용 형식입니다. ssh·git·JSch 에 쓰려면 OpenSSH 형식으로 바꾸세요.', fix: `puttygen key.ppk -O private-openssh -o id_${/ed25519/.test(v[2]) ? 'ed25519' : /ecdsa/.test(v[2]) ? 'ecdsa' : 'rsa'}   # 윈도: PuTTYgen → Conversions → Export OpenSSH key` });
			if (v[1] === '3') problems.push({ level: 'info', title: 'PPK v3 (PuTTY 0.75+)', detail: '오래된 PuTTY·WinSCP·FileZilla 는 v3 를 읽지 못합니다. 그럴 땐 puttygen --ppk-param version=2 로 다시 저장하세요.' });
		} else {
			const blocks = pemBlocks(text);
			const b = blocks.find((x) => /PRIVATE KEY/.test(x.label));
			if (!b) {
				if (pairPub || /---- BEGIN SSH2 PUBLIC KEY ----/.test(text)) {
					r.format = 'public';
					r.formatLabel = '공개키 (개인키 아님)';
					r.pub = pairPub ?? parseRfc4716(text);
					problems.push({ level: 'error', title: '개인키 자리에 공개키를 넣음', detail: '-i·IdentityFile·CI 시크릿에는 .pub 가 아닌 개인키 파일(id_ed25519)을 넣어야 합니다. 공개키는 서버의 ~/.ssh/authorized_keys 에 넣는 것입니다.' });
				} else if (!begins.length) problems.push({ level: 'error', title: '키를 찾지 못함', detail: '-----BEGIN … PRIVATE KEY----- 블록이나 PuTTY-User-Key-File 줄이 없습니다.' });
				return finish(r, pairPub);
			}
			const der = b64decode(b.body);
			if (b.label === 'OPENSSH PRIVATE KEY') {
				r.format = 'openssh';
				r.formatLabel = 'OpenSSH (openssh-key-v1)';
				const magic = 'openssh-key-v1\0';
				if (dec.decode(der.subarray(0, magic.length)) !== magic) throw new Error('openssh-key-v1 머리말이 없습니다');
				const rd = new Reader(der.subarray(magic.length));
				r.cipher = rd.str();
				r.kdf = rd.str();
				const kdfOpts = rd.bytes();
				if (r.kdf === 'bcrypt') {
					const kr = new Reader(kdfOpts);
					kr.bytes();
					r.rounds = kr.u32();
				}
				r.encrypted = r.cipher !== 'none';
				const nkeys = rd.u32();
				if (nkeys !== 1) problems.push({ level: 'info', title: `키 ${nkeys}개`, detail: '한 파일에 키가 여러 개입니다' });
				r.pub = pubFromBlob(rd.bytes());
				const priv = rd.bytes();
				if (!r.encrypted) {
					const pr = new Reader(priv);
					const c1 = pr.u32(),
						c2 = pr.u32();
					if (c1 !== c2) problems.push({ level: 'error', title: '개인키 부분이 깨짐', detail: '확인용 숫자 두 개가 다릅니다.' });
					else {
						const t = pr.str();
						// 종류별 필드 건너뛰고 주석
						const skip: Record<string, number> = { 'ssh-ed25519': 2, 'ssh-rsa': 6, 'ssh-dss': 5 };
						const n = skip[t] ?? (t.startsWith('ecdsa') ? 3 : -1);
						if (n > 0) {
							for (let i = 0; i < n; i++) pr.bytes();
							r.comment = pr.str();
							r.pub.comment = r.comment || undefined;
						}
					}
				} else if (r.rounds !== undefined && r.rounds < 16) problems.push({ level: 'info', title: `bcrypt 반복 ${r.rounds}회`, detail: '암호를 추측하기 쉽게 하지 않으려면 ssh-keygen -a 100 처럼 늘리세요 (기본 16).' });
			} else if (b.label === 'RSA PRIVATE KEY' || b.label === 'EC PRIVATE KEY' || b.label === 'DSA PRIVATE KEY') {
				r.format = b.label === 'RSA PRIVATE KEY' ? 'pkcs1-rsa' : b.label === 'EC PRIVATE KEY' ? 'sec1-ec' : 'dsa';
				r.formatLabel = { 'pkcs1-rsa': 'PEM (PKCS#1, RSA)', 'sec1-ec': 'PEM (SEC1, EC)', dsa: 'PEM (DSA)' }[r.format] as string;
				r.encrypted = /ENCRYPTED/.test(b.headers['Proc-Type'] ?? '');
				r.cipher = b.headers['DEK-Info']?.split(',')[0];
				if (!r.encrypted) r.pub = r.format === 'pkcs1-rsa' ? rsaPubFromPkcs1(der) : r.format === 'sec1-ec' ? ecPubFromSec1(der) : undefined;
				if (r.encrypted) problems.push({ level: 'info', title: '옛 PEM 암호화 (MD5 기반 키 유도)', detail: 'Proc-Type: 4,ENCRYPTED 형식은 암호 추측에 약합니다. OpenSSH 형식으로 다시 저장하면 bcrypt 로 보호됩니다.', fix: 'ssh-keygen -p -f id_rsa   # 암호를 다시 넣으면 OpenSSH 형식으로 저장' });
				problems.push({ level: 'info', title: 'PEM 형식 키', detail: 'OpenSSH 는 그대로 읽습니다. 오래된 JSch(0.1.55 이하)·일부 라이브러리는 OpenSSH 형식을 못 읽어 이 형식을 요구하기도 합니다 (ssh-keygen -m PEM).' });
			} else if (b.label === 'PRIVATE KEY') {
				r.format = 'pkcs8';
				r.formatLabel = 'PEM (PKCS#8)';
				const seq = A.kids(A.parseAll(der));
				const alg = OID[A.oid(A.kids(seq[1])[0])];
				const inner = A.content(seq[2]);
				if (alg === 'rsa') r.pub = rsaPubFromPkcs1(inner);
				else if (alg === 'ec') r.pub = ecPubFromSec1(inner, CURVE_OID[A.oid(A.kids(seq[1])[1])]);
				else if (alg === 'ed25519') {
					const sk = A.content(A.parseAll(inner));
					r.pub = pubFromBlob(wire('ssh-ed25519', ed25519.getPublicKey(sk)));
				}
				if (!r.pub) problems.push({ level: 'info', title: '공개키를 꺼내지 못함', detail: `알고리즘: ${alg ?? A.oid(A.kids(seq[1])[0])}` });
			} else if (b.label === 'ENCRYPTED PRIVATE KEY') {
				r.format = 'pkcs8-encrypted';
				r.formatLabel = 'PEM (PKCS#8, 암호 걸림)';
				r.encrypted = true;
				problems.push({ level: 'info', title: '공개키·지문은 암호를 풀어야 알 수 있음', detail: 'PKCS#8 암호화는 공개키까지 감춥니다.' });
			} else problems.push({ level: 'error', title: `모르는 블록: ${b.label}`, detail: '' });
			if (r.format === 'dsa' || r.pub?.type === 'ssh-dss') problems.push({ level: 'error', title: 'DSA 키', detail: 'OpenSSH 10.0 부터 DSA 를 지원하지 않습니다. Ed25519 키를 새로 만드세요.', fix: 'ssh-keygen -t ed25519' });
		}
	} catch (e) {
		problems.push({ level: 'error', title: '키를 읽지 못함', detail: `${(e as Error).message}. 복사하다 일부가 빠졌거나 글자가 바뀌었을 수 있습니다.` });
	}
	return finish(r, pairPub);
}
function encryptedNote(r: PrivReport) {
	r.problems.push({ level: 'info', title: '암호(passphrase)가 걸린 키', detail: `${r.cipher ?? ''}${r.kdf && r.kdf !== 'none' ? ` · ${r.kdf}` : ''}${r.rounds ? ` ${r.rounds}회` : ''}. CI·자동화에서 쓰면 암호 입력에서 멈춥니다 (ssh-agent 에 미리 넣거나 암호 없는 배포 전용 키를 쓰세요).` });
}
/**
 * 암호 걸린 키를 푼 뒤 다시 읽는다: 붙여 넣은 글에서 그 블록만 평문 PEM 으로 바꿔 공개키·지문·주석·함께 넣은 .pub 짝 확인까지
 * 평문 키와 똑같이 하고, 원래 형식과 암호(방식·KDF·반복)는 남긴다.
 * PKCS#8 은 pkcs8-decrypt.ts, OpenSSH(bcrypt) 는 ssh-decrypt.ts 가 푼다
 */
export function analyzeUnlocked(text: string, plainPem: string, orig: PrivReport, scheme?: string): PrivReport {
	const block = orig.format === 'openssh' ? /-----BEGIN OPENSSH PRIVATE KEY-----[\s\S]*?-----END OPENSSH PRIVATE KEY-----\n?/ : /-----BEGIN ENCRYPTED PRIVATE KEY-----[\s\S]*?-----END ENCRYPTED PRIVATE KEY-----/;
	const r = analyzePrivate(text.replace(block, () => plainPem));
	r.format = orig.format;
	r.formatLabel = orig.format === 'openssh' ? 'OpenSSH (openssh-key-v1, 암호 걸림 · 풀어서 읽음)' : 'PEM (PKCS#8, 암호 걸림 · 풀어서 읽음)';
	r.encrypted = true;
	r.cipher = scheme ?? orig.cipher ?? 'PKCS#8';
	r.kdf = orig.kdf;
	r.rounds = orig.rounds;
	encryptedNote(r);
	return r;
}
/**
 * PuTTY .ppk 의 Private-MAC 을 확인한 결과를 더한다 (ppk-decrypt.ts checkPpk). 주석·공개키는 원래 밖에 있으므로 보고는 그대로 두고 확인 결과만:
 * 맞으면 (암호 걸린 키는) 비밀번호가 맞고 파일이 온전하다는 것, 암호 없는 키가 안 맞으면 파일이 바뀌었다는 것
 */
export function ppkChecked(orig: PrivReport, macOk: boolean): PrivReport {
	const r: PrivReport = { ...orig, problems: [...orig.problems] };
	if (macOk) r.problems.push({ level: 'info', title: 'Private-MAC 확인: 파일이 온전함', detail: orig.encrypted ? '비밀번호로 개인 부분을 풀어 확인했습니다.' : '암호 없는 키라 비밀번호 없이 확인했습니다.' });
	else r.problems.push({ level: 'error', title: 'Private-MAC 이 맞지 않음', detail: '파일 내용이 바뀌었거나 깨졌습니다 (복사 중 줄이 빠졌거나 손으로 고친 경우). PuTTY·puttygen 도 이 키를 읽지 않습니다.', fix: '원본 .ppk 를 다시 받으세요' });
	return r;
}
/** 암호 걸린 PKCS#8 을 푼 뒤 (analyzeUnlocked 의 PKCS#8 경우) */
function finish(r: PrivReport, pairPub?: PubKey): PrivReport {
	if (r.pub?.weak) r.problems.push({ level: r.pub.weak.level, title: '약한 키', detail: r.pub.weak.why, fix: 'ssh-keygen -t ed25519' });
	if (pairPub && r.pub && r.format !== 'public') {
		const match = pairPub.sha256 === r.pub.sha256;
		r.pair = { pub: pairPub, match };
		if (!match) r.problems.push({ level: 'error', title: '공개키와 짝이 안 맞음', detail: `개인키 ${r.pub.sha256} / 공개키 ${pairPub.sha256}. 다른 키의 .pub 입니다.`, fix: 'ssh-keygen -y -f id_ed25519 > id_ed25519.pub   # 개인키에서 공개키 다시 만들기' });
	}
	if (r.encrypted && r.format !== 'putty') encryptedNote(r);
	return r;
}

// ── 붙여 넣은 공개키 글 (여러 줄 가능) ──
export type PubEntry = { n: number; key?: PubKey; error?: string; raw: string; source: 'openssh' | 'rfc4716' };
export function parsePublicKeys(text: string): PubEntry[] {
	if (/---- BEGIN SSH2 PUBLIC KEY ----/.test(text)) {
		const out: PubEntry[] = [];
		for (const m of text.matchAll(/---- BEGIN SSH2 PUBLIC KEY ----[\s\S]*?---- END SSH2 PUBLIC KEY ----/g)) {
			const n = text.slice(0, m.index).split('\n').length;
			try {
				out.push({ n, key: parseRfc4716(m[0]), raw: m[0], source: 'rfc4716' });
			} catch (e) {
				out.push({ n, error: (e as Error).message, raw: m[0], source: 'rfc4716' });
			}
		}
		return out;
	}
	return parseAuthorizedKeys(text).map((l) => ({ n: l.n, key: l.key, error: l.error, raw: l.raw, source: 'openssh' }));
}

/** 붙여 넣은 글이 무엇인지 */
export function sniff(text: string): 'private' | 'authorized_keys' | 'known_hosts' | 'public' | 'config' | 'unknown' {
	const t = text.trim();
	if (/PRIVATE KEY-----|^PuTTY-User-Key-File-/m.test(t)) return 'private';
	if (/^\s*(Host|Match)\s+\S/im.test(t) && /^\s+(HostName|User|Port|IdentityFile|ProxyJump|ProxyCommand)\s/im.test(t)) return 'config';
	const lines = t.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
	if (lines.some((l) => /^(@cert-authority|@revoked)\s|^\|1\|/.test(l))) return 'known_hosts';
	if (lines.length && lines.every((l) => /^\S+\s+(ssh-|ecdsa-|sk-)/.test(l) && !/^(ssh-|ecdsa-|sk-)/.test(l)) && lines.some((l) => /^[\w.[\]:*?,-]+\s/.test(l) && !/=/.test(l.split(/\s/)[0]))) return 'known_hosts';
	if (lines.some((l) => /^[\w-]+(=("[^"]*")?)?(,[\w-]+(=("[^"]*")?)?)*\s+(ssh-|ecdsa-|sk-)/.test(l))) return 'authorized_keys';
	if (/---- BEGIN SSH2 PUBLIC KEY ----/.test(t) || lines.some((l) => KEYTYPE.test(l.split(/\s+/)[0]))) return lines.length > 1 ? 'authorized_keys' : 'public';
	return 'unknown';
}
