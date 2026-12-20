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
