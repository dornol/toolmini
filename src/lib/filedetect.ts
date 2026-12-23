// 홈 화면에 끌어다 놓거나 붙여 넣은 파일 → 맞는 도구 추천.
// 확장자는 바뀌기 쉬워 앞부분 바이트(매직 넘버·zip 첫 항목·DER 구조)를 먼저 보고, 확장자는 같은 꼴 안에서 고를 때만 쓴다.
// 글 파일이면 detect.ts 로 글을 보고 넘긴다(mode 'text'). 그 밖은 파일째 넘긴다(mode 'file', handoff.ts 의 sendFileTo).
import type { Candidate } from './detect.js';
import { sniffImage } from './imgsniff.js';

export type FileCandidate = Candidate & { mode: 'file' };
/** mime: 내용으로 본 형식 (파일의 type 이 비었거나 확장자와 다를 때 바로잡아 넘긴다: WebKit 은 type 없는 SVG·그림 Blob 을 못 그린다) */
export type FileKind = { kind: string; label: string; text: boolean; mime?: string };

const IMAGE_MIME: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', ico: 'image/x-icon', avif: 'image/avif', heic: 'image/heic', tiff: 'image/tiff' };

/** 앞부분을 이만큼 읽어 판단한다 (zip 의 항목 이름·HWP 서명이 들어갈 만큼) */
export const HEAD_BYTES = 64 * 1024;
/** 글 파일을 글로 넘길 수 있는 크기 (sessionStorage 는 대개 5MB, 글자는 UTF-16 이라 그 절반쯤) */
export const TEXT_MAX = 2 * 1024 * 1024;

const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, Math.min(b.length, i + n)));
const starts = (b: Uint8Array, t: string, at = 0) => b.length >= at + t.length && [...t].every((c, k) => b[at + k] === c.charCodeAt(0));
const has = (b: Uint8Array, t: string) => {
	const n = t.length;
	const first = t.charCodeAt(0);
	outer: for (let i = 0; i + n <= b.length; i++) {
		if (b[i] !== first) continue;
		for (let k = 1; k < n; k++) if (b[i + k] !== t.charCodeAt(k)) continue outer;
		return true;
	}
	return false;
};
const ext = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';

/** zip 첫 항목 이름과 (저장만 했을 때) 내용 앞부분 */
function zipFirst(b: Uint8Array): { name: string; data: string } | null {
	if (!starts(b, 'PK\x03\x04') || b.length < 30) return null;
	const method = b[8] | (b[9] << 8);
	const csize = b[18] | (b[19] << 8) | (b[20] << 16) | (b[21] << 24);
	const nl = b[26] | (b[27] << 8);
	const xl = b[28] | (b[29] << 8);
	const name = new TextDecoder().decode(b.subarray(30, 30 + nl));
	const data = method === 0 ? ascii(b, 30 + nl + xl, Math.min(csize >>> 0, 100)) : '';
	return { name, data };
}

/** DER SEQUENCE 머리 길이 (0x30 다음 길이 바이트 수 포함), 아니면 0 */
function derSeq(b: Uint8Array, at: number): number {
	if (b[at] !== 0x30) return 0;
	const l = b[at + 1];
	if (l < 0x80) return 2;
	const n = l & 0x7f;
	return n >= 1 && n <= 4 ? 2 + n : 0;
}

/** NUL 이 없고 UTF-8(끝은 잘렸을 수 있음)이나 흔한 한글 인코딩으로 읽히면 글 */
export function looksText(b: Uint8Array): boolean {
	const n = Math.min(b.length, 8192);
	let ctrl = 0;
	for (let i = 0; i < n; i++) {
		const c = b[i];
		if (c === 0) return false;
		if (c < 0x20 && c !== 9 && c !== 10 && c !== 13 && c !== 12 && c !== 27) ctrl++;
	}
	return ctrl <= n / 100;
}

/** 무슨 파일인지 (화면에 보여 줄 이름과 글 파일 여부) */
export function fileKind(name: string, head: Uint8Array): FileKind {
	const b = head;
	const e = ext(name);
	if (starts(b, '%PDF-')) return { kind: 'pdf', label: 'PDF', text: false, mime: 'application/pdf' };
	const img = sniffImage(b);
	if (img) return { kind: 'image', label: `그림 (${img.toUpperCase()})`, text: false, mime: IMAGE_MIME[img] };
	if (starts(b, '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')) {
		if (e === 'hwp' || e === 'hwt' || has(b, 'HWP Document File') || has(b, 'H\0W\0P\0')) return { kind: 'hwp', label: '한글 문서 (HWP)', text: false };
		return { kind: 'ole', label: 'MS Office 97~2003 문서 (OLE)', text: false };
	}
	const z = zipFirst(b);
	if (z || starts(b, 'PK\x05\x06')) {
		if (z?.name === 'mimetype' && z.data.startsWith('application/epub+zip')) return { kind: 'epub', label: '전자책 (EPUB)', text: false, mime: 'application/epub+zip' };
		if (z?.name === 'mimetype' && z.data.startsWith('application/hwp+zip')) return { kind: 'hwp', label: '한글 문서 (HWPX)', text: false };
		if (e === 'cbz') return { kind: 'ebook', label: '만화책 (CBZ)', text: false };
		if (has(b, 'word/') || e === 'docx') return { kind: 'docx', label: 'Word 문서 (DOCX)', text: false };
		if (has(b, 'xl/') || e === 'xlsx' || e === 'xlsm') return { kind: 'xlsx', label: '엑셀 (XLSX)', text: false };
		if (/^(jar|war|ear)$/.test(e) || has(b, 'META-INF/MANIFEST.MF') || has(b, '.class') || has(b, 'BOOT-INF/')) return { kind: 'jar', label: /^(jar|war|ear)$/.test(e) ? `Java 압축 (${e.toUpperCase()})` : 'Java 압축 (JAR)', text: false };
		return { kind: 'zip', label: 'ZIP', text: false };
	}
	if (starts(b, 'BOOKMOBI', 60)) return { kind: 'ebook', label: e === 'azw3' ? '전자책 (AZW3)' : '전자책 (MOBI)', text: false };
	if (b[0] === 0xca && b[1] === 0xfe && b[2] === 0xba && b[3] === 0xbe) return { kind: 'class', label: 'Java class', text: false };
	if (b[0] === 0xfe && b[1] === 0xed && b[2] === 0xfe && b[3] === 0xed) return { kind: 'keystore', label: 'Java 키스토어 (JKS)', text: false };
	if (b[0] === 0xce && b[1] === 0xce && b[2] === 0xce && b[3] === 0xce) return { kind: 'keystore', label: 'Java 키스토어 (JCEKS)', text: false };
	if (starts(b, 'MDMP')) return { kind: 'dmp', label: 'Windows 덤프 (minidump)', text: false };
	if (b[0] === 0x1f && b[1] === 0x8b) return { kind: 'gzip', label: 'gzip', text: false };
	if (starts(b, 'JAVA PROFILE 1.0.')) return { kind: 'hprof', label: 'Java 힙 덤프 (hprof)', text: false };
	const h = derSeq(b, 0);
	if (h) {
		// PKCS#12: SEQUENCE { INTEGER 3, SEQUENCE ... } · 인증서·CSR: SEQUENCE { SEQUENCE ... } · PKCS#7: SEQUENCE { OID 1.2.840.113549.1.7.2 }
		if (b[h] === 0x02 && b[h + 1] === 0x01 && b[h + 2] === 0x03) return { kind: 'p12', label: 'PKCS#12 키스토어', text: false };
		if (b[h] === 0x06 && b[h + 1] === 0x09 && b[h + 2] === 0x2a && b[h + 10] === 0x02) return { kind: 'der', label: 'PKCS#7 인증서 묶음 (DER)', text: false };
		if (derSeq(b, h)) return { kind: e === 'key' ? 'derkey' : 'der', label: e === 'csr' || e === 'req' ? 'CSR (DER)' : e === 'key' ? '키 (DER)' : '인증서 (DER)', text: false };
	}
	if (looksText(b)) {
		if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(new TextDecoder().decode(b.subarray(0, 4096)))) return { kind: 'svg', label: '그림 (SVG)', text: true, mime: 'image/svg+xml' };
		return { kind: 'text', label: '글 파일', text: true };
	}
	return { kind: 'binary', label: '바이너리 파일', text: false };
}

/** 파일째 넘길 도구 (글 파일은 글 추천에 더해 파일이 더 나은 도구만) */
export function detectFile(name: string, head: Uint8Array, size: number): { kind: FileKind; cands: FileCandidate[] } {
	const k = fileKind(name, head);
	const e = ext(name);
	const c: FileCandidate[] = [];
	const add = (slug: string, score: number, reason: string, target?: string, note?: string) => c.push({ slug, score, reason, target, note, mode: 'file' });
	switch (k.kind) {
		case 'pdf':
			add('pdf', 95, '%PDF- 로 시작 — 쪽 보기·합치기·나누기·돌리기·암호');
			break;
		case 'image':
			add('image-edit', 90, '그림 — 가리기·모자이크·자르기·글 넣기·민감정보 자동 가리기', 'edit');
			add('ocr', 75, '그림 속 글자 읽기 (한국어·영어)');
			add('qr', 70, 'QR·바코드 읽기', 'read', '읽기 탭');
			add('image-edit', 62, 'PNG·JPG·WebP·AVIF 로 바꾸기·크기 맞추기', 'convert', '여러 장 변환 탭');
			add('image-edit', 58, 'AI 배경 제거 → 투명 PNG', 'bg', '배경 제거 탭');
			add('ascii', 55, '그림 → ASCII 아트', 'art', 'ASCII 아트 탭');
			add('pdf', 50, '그림을 PDF 로 묶기');
			add('web', 45, '파비콘 세트 (ico·PNG·apple-touch-icon·manifest)', 'favicon', '파비콘 세트 탭');
			add('base64', 40, 'data: URI·Base64 로', 'file', '파일 → Base64');
			break;
		case 'svg':
			add('image-edit', 92, 'SVG 그림 — 래스터로 바꿔 편집·PNG 저장', 'edit');
			add('web', 88, 'SVG 줄이기 (편집기 흔적·기본값 지우기) · data URI', 'svg', 'SVG 줄이기 탭');
			add('image-edit', 60, 'PNG·JPG·WebP 로 바꾸기', 'convert', '여러 장 변환 탭');
			add('web', 55, '파비콘 세트 (ico·PNG·manifest)', 'favicon', '파비콘 세트 탭');
			break;
		case 'hwp':
			add('hwp', 95, k.kind === 'hwp' && head[0] === 0xd0 ? 'OLE 문서 안에 HWP 서명 — 본문·표 보기, 텍스트·Markdown·HTML 로' : 'zip 의 mimetype 이 application/hwp+zip — 본문·표 보기');
			break;
		case 'docx':
			add('hwp', 90, 'zip 안에 word/ — 본문·표를 텍스트·Markdown·HTML 로', undefined, 'DOCX 도 읽음');
			break;
		case 'xlsx':
			add('csv', 95, 'zip 안에 xl/ — 시트를 표로 보고 JSON·SQL·CSV 로');
			break;
		case 'epub':
			add('epub', 95, 'zip 의 mimetype 이 application/epub+zip — 책 읽기', 'view', '보기 탭');
			break;
		case 'ebook':
			add('epub', 92, `${k.label} — 책 읽기`, 'view', '보기 탭');
			break;
		case 'jar':
		case 'class':
			add('jar', 95, k.kind === 'class' ? 'CAFEBABE — class 파일 버전(필요한 Java)' : 'zip 안에 MANIFEST·class — 필요한 Java 버전·라이브러리·취약점');
			break;
		case 'zip':
			add('jar', 45, 'zip — 안에 든 class·jar 검사');
			break;
		case 'keystore':
		case 'p12':
			add('keystore', 95, k.kind === 'p12' ? 'DER SEQUENCE { INTEGER 3 … } — PKCS#12 (.p12·.pfx)' : `${k.label} 서명 — 별칭·인증서·유효기간, 비밀번호로 열기`);
			if (k.kind === 'p12') add('x509', 50, 'PKCS#12 안의 인증서 보기');
			break;
		case 'der':
			add('x509', 92, 'DER 인증서 — 주체·SAN·유효기간·확장·체인');
			add('keystore', 45, '키스토어에 넣기');
			break;
		case 'derkey':
			add('x509', 80, 'DER 키 — 종류·길이');
			break;
		case 'dmp':
			add('dmp', 95, 'MDMP — 예외·호출 스택·모듈');
			break;
		case 'gzip':
			if (/gc/i.test(name)) add('gclog', 88, '이름에 gc 가 든 gzip — 풀어서 GC 로그 분석');
			add('base64', 80, '1F 8B — gzip 풀기', 'gzip', 'gzip 풀기');
			if (/\.(log|txt)\.gz$/i.test(name) && !/gc/i.test(name)) add('gclog', 40, '.log.gz — GC 로그면');
			break;
		case 'hprof':
			break;
		case 'text':
			if (/^(csv|tsv)$/.test(e)) add('csv', 92, `.${e} — 인코딩(UTF-8·CP949)·구분자를 맞춰 표로`);
			if (/\.gz$/i.test(name)) break;
			if (size > TEXT_MAX && /gc/i.test(name)) add('gclog', 85, '큰 GC 로그 — 파일째 분석');
			if (size > TEXT_MAX && /^(csv|tsv|txt)$/.test(e)) add('csv', 50, '큰 표 파일 — 파일째 열기');
			break;
	}
	if (k.kind !== 'text' && k.kind !== 'svg') {
		add('hash', 30, '파일 해시 (SHA-256 등)');
		if (k.kind !== 'image') add('base64', 25, '파일 → Base64', 'file', '파일 → Base64');
	}
	c.sort((a, b) => b.score - a.score);
	return { kind: k, cands: c };
}

/** 파일로 넘길 수 없는 까닭 (도구가 없는 꼴) */
export function fileNote(k: FileKind): string | undefined {
	if (k.kind === 'hprof') return 'hprof 힙 덤프는 브라우저에서 열기엔 너무 커서 읽지 않습니다. jmap -histo 출력이나 jcmd GC.class_histogram 을 붙여 넣으면 힙 히스토그램 분석으로 봅니다.';
	if (k.kind === 'ole') return '.doc·.xls·.ppt (97~2003) 는 읽지 않습니다. DOCX·XLSX 로 저장하면 열 수 있습니다.';
	if (k.kind === 'heic') return undefined;
	return undefined;
}

/** 넘길 파일: 내용으로 본 형식과 type 이 다르면 type 만 바꾼 새 File (이름·바이트는 그대로) */
export function withMime(file: File, k: FileKind): File {
	if (!k.mime || file.type === k.mime) return file;
	return new File([file], file.name, { type: k.mime, lastModified: file.lastModified });
}
