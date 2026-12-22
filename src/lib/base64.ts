// Base64 디코딩 (/base64): 표준·URL-safe, = 없어도, 공백·줄바꿈(MIME 76자 줄) 무시, data: URL 접두 허용.
// 받는 것과 거부하는 것은 Java Base64.getDecoder()·getUrlDecoder() 와 Python base64.b64decode(validate=True) 와 같다 (tests/fixtures/base64)

export type Decoded = { bytes: Uint8Array; text: string | null; alphabet: 'std' | 'url' | 'either'; dataUrl?: string };

const STD = /^[A-Za-z0-9+/]*$/;
const URL_SAFE = /^[A-Za-z0-9\-_]*$/;

export function decodeBase64(input: string): Decoded {
	let s = input;
	const data = /^\s*data:([^,]*?);base64,/i.exec(s);
	if (data) s = s.slice(data[0].length);
	s = s.replace(/\s+/g, '');
	const pad = /=*$/.exec(s)![0].length;
	const body = s.slice(0, s.length - pad);
	if (body.includes('=')) throw new Error('= 는 끝에만 올 수 있습니다');
	const bad = /[^A-Za-z0-9+/\-_]/.exec(body);
	if (bad) throw new Error(`Base64 에 없는 글자 "${bad[0]}" (${bad.index + 1}번째)`);
	const std = STD.test(body), url = URL_SAFE.test(body);
	if (!std && !url) throw new Error('표준(+/)과 URL-safe(-_) 글자가 섞여 있습니다');
	if (body.length % 4 === 1) throw new Error('길이가 맞지 않습니다: 글자 하나가 빠졌거나 남습니다');
	if (pad && (body.length + pad) % 4 !== 0) throw new Error('= 개수가 맞지 않습니다');
	const bin = atob((std ? body : body.replace(/-/g, '+').replace(/_/g, '/')).padEnd(Math.ceil(body.length / 4) * 4, '='));
	const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
	let text: string | null;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		text = null;
	}
	return { bytes, text, alphabet: std && url ? 'either' : std ? 'std' : 'url', dataUrl: data?.[1] || (data ? '' : undefined) };
}

/** 16진수 덤프 (주소·16바이트씩·ASCII) */
export function hexDump(b: Uint8Array, max = 4096): string {
	const lines: string[] = [];
	for (let i = 0; i < Math.min(b.length, max); i += 16) {
		const row = b.subarray(i, i + 16);
		const hex = [...row].map((x) => x.toString(16).padStart(2, '0')).join(' ');
		const ascii = [...row].map((x) => (x >= 0x20 && x < 0x7f ? String.fromCharCode(x) : '.')).join('');
		lines.push(`${i.toString(16).padStart(8, '0')}  ${hex.padEnd(47)}  ${ascii}`);
	}
	if (b.length > max) lines.push(`… (${b.length - max}바이트 더)`);
	return lines.join('\n');
}

// ── HTTP Basic 인증 (RFC 7617) ──
const utf8b64 = (s: string) => {
	const b = new TextEncoder().encode(s);
	let bin = '';
	for (const x of b) bin += String.fromCharCode(x);
	return btoa(bin);
};
/** Authorization 헤더 값. 아이디에 : 가 있으면 서버가 잘못 나누므로 알린다 */
export function basicAuth(user: string, pass: string): { value: string; notes: string[] } {
	const notes: string[] = [];
	if (user.includes(':')) notes.push('아이디에 : 가 있으면 서버는 첫 : 에서 나눠 아이디를 잘못 읽습니다 (RFC 7617)');
	if (/[^\x20-\x7e]/.test(user + pass)) notes.push('ASCII 밖의 글자는 UTF-8 로 넣었습니다 (curl·브라우저·Spring Security 기본과 같음). Python requests 는 Latin-1 로 넣어 결과가 다를 수 있습니다');
	return { value: 'Basic ' + utf8b64(`${user}:${pass}`), notes };
}
/** "Authorization: Basic …", "Basic …", 또는 Base64 만 → 아이디·비밀번호 */
export function parseBasic(s: string): { user: string; pass: string; notes: string[] } {
	const m = /^\s*(?:(?:proxy-)?authorization\s*:\s*)?(?:basic\s+)?([A-Za-z0-9+/=_-]+)\s*$/i.exec(s);
	if (!m) throw new Error('Basic 인증 값이 아닙니다 (Authorization: Basic dXNlcjpwYXNz 꼴)');
	const d = decodeBase64(m[1]);
	const notes: string[] = [];
	let text = d.text;
	if (text === null) {
		text = new TextDecoder('latin1').decode(d.bytes);
		notes.push('UTF-8 이 아니라 Latin-1 로 읽었습니다');
	}
	const i = text.indexOf(':');
	if (i < 0) throw new Error('풀어 보니 아이디:비밀번호 꼴이 아닙니다 (: 가 없음)');
	return { user: text.slice(0, i), pass: text.slice(i + 1), notes };
}
