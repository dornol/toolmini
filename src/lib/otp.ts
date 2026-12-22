// OTP (/otp): HOTP(RFC 4226)·TOTP(RFC 6238), Base32 비밀키, otpauth:// 주소 (Google Authenticator Key URI).
// RFC 의 시험 벡터와 oathtool·pyotp 가 낸 값으로 맞춘다 (tests/fixtures/otp).

export type Algo = 'SHA1' | 'SHA256' | 'SHA512';
export type OtpParams = { type: 'totp' | 'hotp'; secret: Uint8Array; algo: Algo; digits: number; period: number; counter: number; issuer?: string; account?: string };

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 Base32 (대소문자·공백·하이픈·= 상관없음) */
export function base32Decode(s: string): Uint8Array {
	const t = s.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
	const bad = /[^A-Z2-7]/.exec(t);
	if (bad) throw new Error(`Base32 에 없는 글자 "${bad[0]}" (${bad.index + 1}번째): A-Z 와 2-7 만 씁니다${/[018]/.test(bad[0]) ? ' (0·1·8 은 O·I·B 를 잘못 읽은 것일 수 있습니다)' : ''}`);
	if ([1, 3, 6].includes(t.length % 8)) throw new Error('Base32 길이가 맞지 않습니다 (글자가 빠졌거나 남습니다)');
	const out: number[] = [];
	let bits = 0, val = 0;
	for (const c of t) {
		val = (val << 5) | B32.indexOf(c);
		bits += 5;
		if (bits >= 8) {
			out.push((val >>> (bits - 8)) & 0xff);
			bits -= 8;
		}
	}
	return Uint8Array.from(out);
}
export function base32Encode(b: Uint8Array, pad = false): string {
	let out = '', bits = 0, val = 0;
	for (const x of b) {
		val = (val << 8) | x;
		bits += 8;
		while (bits >= 5) {
			out += B32[(val >>> (bits - 5)) & 31];
			bits -= 5;
		}
	}
	if (bits) out += B32[(val << (5 - bits)) & 31];
	return pad ? out.padEnd(Math.ceil(out.length / 8) * 8, '=') : out;
}

const HASH: Record<Algo, string> = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' };

/** RFC 4226 HOTP: HMAC(비밀키, 8바이트 카운터) → 동적 잘라내기 → digits 자리 */
export async function hotp(secret: Uint8Array, counter: number | bigint, digits = 6, algo: Algo = 'SHA1'): Promise<string> {
	const msg = new Uint8Array(8);
	new DataView(msg.buffer).setBigUint64(0, BigInt(counter));
	const key = await crypto.subtle.importKey('raw', secret as BufferSource, { name: 'HMAC', hash: HASH[algo] }, false, ['sign']);
	const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
	const o = h[h.length - 1] & 0x0f;
	const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
	return String(bin % 10 ** digits).padStart(digits, '0');
}

/** RFC 6238 TOTP: 카운터 = floor((지금 - T0) / period) */
export const timeStep = (ms: number, period = 30) => Math.floor(ms / 1000 / period);
export const totp = (secret: Uint8Array, ms: number, digits = 6, algo: Algo = 'SHA1', period = 30) => hotp(secret, timeStep(ms, period), digits, algo);

/** 받은 코드가 맞는지: 앞뒤 window 칸까지 보고 몇 칸 차이인지 (시계가 어긋났는지 보려고) */
export async function verify(p: OtpParams, code: string, ms: number, window = 1): Promise<{ ok: boolean; offset?: number }> {
	const c = code.replace(/\s/g, '');
	if (p.type === 'hotp') {
		for (let d = 0; d <= window * 10; d++) if ((await hotp(p.secret, p.counter + d, p.digits, p.algo)) === c) return { ok: true, offset: d };
		return { ok: false };
	}
	const step = timeStep(ms, p.period);
	for (let d = 0; d <= window; d++)
		for (const s of d ? [-d, d] : [0]) if ((await hotp(p.secret, step + s, p.digits, p.algo)) === c) return { ok: true, offset: s };
	return { ok: false };
}

/** otpauth://totp/발급자:계정?secret=…&issuer=…  (Google Authenticator Key URI Format) */
export function buildUri(p: OtpParams): string {
	const label = encodeURIComponent(p.issuer ? `${p.issuer}:${p.account ?? ''}` : (p.account ?? '')).replace(/%3A/g, ':');
	const q = new URLSearchParams({ secret: base32Encode(p.secret) });
	if (p.issuer) q.set('issuer', p.issuer);
	if (p.algo !== 'SHA1') q.set('algorithm', p.algo);
	if (p.digits !== 6) q.set('digits', String(p.digits));
	if (p.type === 'totp' && p.period !== 30) q.set('period', String(p.period));
	if (p.type === 'hotp') q.set('counter', String(p.counter));
	return `otpauth://${p.type}/${label}?${q.toString().replace(/\+/g, '%20')}`;
}
export function parseUri(uri: string): { params: OtpParams; notes: string[] } {
	const m = /^otpauth:\/\/(totp|hotp)\/([^?]*)\?(.*)$/i.exec(uri.trim());
	if (!m) throw new Error('otpauth://totp/… 또는 otpauth://hotp/… 주소가 아닙니다');
	const q = new URLSearchParams(m[3]);
	const notes: string[] = [];
	const label = decodeURIComponent(m[2]);
	const [li, la] = label.includes(':') ? [label.slice(0, label.indexOf(':')), label.slice(label.indexOf(':') + 1).trim()] : [undefined, label];
	const issuer = q.get('issuer') ?? li;
	if (li && q.get('issuer') && li !== q.get('issuer')) notes.push(`이름 앞의 발급자(${li})와 issuer 값(${q.get('issuer')})이 다릅니다`);
	const secret = q.get('secret');
	if (!secret) throw new Error('secret 이 없습니다');
	const algo = (q.get('algorithm') ?? 'SHA1').toUpperCase() as Algo;
	if (!HASH[algo]) throw new Error(`알 수 없는 algorithm: ${algo} (SHA1·SHA256·SHA512)`);
	if (algo !== 'SHA1') notes.push('Google Authenticator 는 algorithm·digits·period 를 무시하고 SHA1·6자리·30초로 계산하는 판이 있습니다');
	const digits = Number(q.get('digits') ?? 6);
	if (![6, 7, 8].includes(digits)) throw new Error(`digits 는 6·7·8 이어야 합니다: ${q.get('digits')}`);
	const period = Number(q.get('period') ?? 30);
	const type = m[1].toLowerCase() as 'totp' | 'hotp';
	if (type === 'hotp' && !q.has('counter')) notes.push('hotp 인데 counter 가 없어 0 으로 봅니다');
	return { params: { type, secret: base32Decode(secret), algo, digits, period, counter: Number(q.get('counter') ?? 0), issuer: issuer || undefined, account: la || undefined }, notes };
}

export function randomSecret(bytes = 20): Uint8Array {
	return crypto.getRandomValues(new Uint8Array(bytes));
}
