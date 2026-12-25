// keytool -list [-v] · keytool -printcert 출력 읽기 (영어·한국어). 키스토어 파일 없이 출력만 붙여 넣은 것: 항목·인증서 체인·만료를 본다.
// JDK 8·11·17·21·25 출력으로 시험 (tests/fixtures/keytooltext). 알아 둔 JDK 버그:
//  - JDK 8 한국어: 「인증서 지문:」 아래 이름표가 한 줄씩 밀린다 (MD5: 에 SHA1 값, SHA256: 에 서명 알고리즘, 버전: {10}).
//    그래서 지문 뒤 항목(지문·서명 알고리즘·키·버전)은 이름표가 아니라 값의 꼴로 가린다
//  - JDK 25 한국어 -printcert: 「인증서[1]:」 다음 줄에서 「keytool 오류: java.util.IllegalFormatConversionException」로 멈춘다

export type KtName = { type: string; value: string };
export type KtCert = {
	owner: string | null;
	issuer: string | null;
	serial: string | null;
	notBefore: Date | null;
	notAfter: Date | null;
	/** 날짜를 못 읽었을 때 (모르는 시간대 약어 등) 원래 글 */
	validText: string | null;
	sha1: string | null;
	sha256: string | null;
	sigAlg: string | null;
	keyAlg: string | null;
	version: number | null;
	sans: KtName[];
	ca: boolean | null;
};
export type KtEntry = { alias: string; created: string | null; type: string; chain: KtCert[]; /** -list (자세히 아님) 의 SHA-256 지문 */ fingerprint: string | null };
export type KtDump = { storeType: string | null; provider: string | null; count: number | null; entries: KtEntry[]; /** -printcert 처럼 별칭 없이 나온 인증서 */ certs: KtCert[]; errors: string[]; verbose: boolean };

const L = {
	storeType: /^(?:Keystore type|키 저장소 유형): ?(.*)$/,
	provider: /^(?:Keystore provider|키 저장소 제공자): ?(.*)$/,
	count: /^(?:Your keystore contains (\d+) entr(?:y|ies)|키 저장소에 (\d+)개의 항목이 포함되어 있습니다)\.?$/,
	alias: /^(?:Alias name|별칭 이름): ?(.*)$/,
	created: /^(?:Creation date|생성 날짜): ?(.*)$/,
	entryType: /^(?:Entry type|항목 유형): ?(.*)$/,
	cert: /^(?:Certificate|인증서)\[(\d+)\]:$/,
	owner: /^(?:Owner|소유자): ?(.*)$/,
	issuer: /^(?:Issuer|발행자): ?(.*)$/,
	serial: /^(?:Serial number|일련 번호): ?(.*)$/,
	valid: /^(?:Valid from|적합한 시작 날짜): (.+?) (?:until|종료 날짜): (.+)$/,
	extensions: /^(?:Extensions|확장): ?$/,
	error: /^(?:keytool error|keytool 오류): (.*)$/,
	// 「별칭, 날짜, 종류,」: 영어 날짜는 「Dec 10, 2026」 로 쉼표가 들어 있어 날짜 꼴(영어·한국어 「2026. 12. 10.」)을 먼저 맞춘다
	listLine: /^(.+?), ([A-Z][a-z]{2} \d{1,2}, \d{4}|\d{4}\. ?\d{1,2}\. ?\d{1,2}\.?|[^,]+), (PrivateKeyEntry|trustedCertEntry|SecretKeyEntry|keyEntry|[A-Za-z]+Entry), ?$/,
	listFp: /^(?:Certificate fingerprint \(SHA-256\)|인증서 지문\(SHA-256\)|Certificate fingerprint \(SHA1\)|인증서 지문\(SHA1\)): ([0-9A-F:]+)$/
};

/** keytool 출력으로 보이는지: 오류 줄·머리(키 저장소 유형)·별칭 줄·-printcert 의 인증서[1] 다음 소유자 */
export const isKeytoolText = (text: string) =>
	/^(?:keytool error|keytool 오류): \S/m.test(text) ||
	/^(?:Keystore type|키 저장소 유형): \S/m.test(text) || (/^(?:Alias name|별칭 이름): /m.test(text) && /^(?:Entry type|항목 유형): /m.test(text)) || /^(?:Certificate|인증서)\[1\]:\r?\n(?:Owner|소유자): /m.test(text);

// Java Date.toString 의 시간대 약어 (keytool 은 JVM 기본 시간대로 찍는다): 흔한 것만. 모르는 약어는 날짜를 비우고 원래 글을 둔다
const ZONES: Record<string, number> = { UTC: 0, GMT: 0, Z: 0, KST: 540, JST: 540, CST: -360, CDT: -300, EST: -300, EDT: -240, PST: -480, PDT: -420, MST: -420, MDT: -360, CET: 60, CEST: 120, BST: 60, IST: 330, SGT: 480, HKT: 480, AEST: 600, AEDT: 660 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 「Thu Dec 10 12:10:45 UTC 2026」 (Java Date.toString) */
export function parseJavaDate(s: string): Date | null {
	const m = /^[A-Z][a-z]{2} ([A-Z][a-z]{2}) (\d{1,2}) (\d\d):(\d\d):(\d\d) ([A-Z]{1,5}|[+-]\d\d:?\d\d|GMT[+-]\d\d:?\d\d) (\d{4})$/.exec(s.trim());
	if (!m) return null;
	const mon = MONTHS.indexOf(m[1]);
	const z = /^(?:GMT)?([+-])(\d\d):?(\d\d)$/.exec(m[6]);
	const off = z ? (z[1] === '-' ? -1 : 1) * (+z[2] * 60 + +z[3]) : ZONES[m[6]];
	if (mon < 0 || off === undefined) return null;
	return new Date(Date.UTC(+m[7], mon, +m[2], +m[3], +m[4], +m[5]) - off * 60000);
}

const HEX = /^(?:[0-9A-F]{2}:)+[0-9A-F]{2}$/;
/**
 * 서명 알고리즘 이름: 「SHA256withRSA」 꼴(낱말 글자만, with 가 맨 앞·맨 끝이 아닌 곳에) 이나 이름이 정해진 것.
 * \w+with\w+ 한 정규식은 with 가 될 자리를 모두 되짚어 「awithawith…」 10만 자에 1초: 둘로 나눠 본다 (andMGF1 꼬리도 \w 라 같은 뜻)
 */
const SIG_NAMED = /^(?:Ed25519|Ed448|EdDSA|RSASSA-PSS|ML-DSA-\d+|SLH-DSA[\w-]*)$/;
export const isSigName = (v: string) => (/^\w+$/.test(v) && /.with./.test(v)) || SIG_NAMED.test(v);
const KEY = /(?:-bit|비트) |^(?:Ed25519|Ed448|X25519|X448|ML-DSA-\d+|ML-KEM-\d+)(?: key| 키)?$/;

function newCert(): KtCert {
	return { owner: null, issuer: null, serial: null, notBefore: null, notAfter: null, validText: null, sha1: null, sha256: null, sigAlg: null, keyAlg: null, version: null, sans: [], ca: null };
}

/** 인증서 한 개: 소유자~확장 끝 (다음 인증서·별칭·*** 줄 전까지) */
function readCert(lines: string[], i: number, c: KtCert): number {
	let inExt = false;
	for (; i < lines.length; i++) {
		const raw = lines[i];
		const t = raw.trim();
		if (L.cert.test(t) || L.alias.test(t) || /^\*{10,}$/.test(t) || L.error.test(t)) break;
		let m: RegExpExecArray | null;
		if (!inExt) {
			if ((m = L.owner.exec(t))) c.owner = m[1];
			else if ((m = L.issuer.exec(t))) c.issuer = m[1];
			else if ((m = L.serial.exec(t))) c.serial = m[1].toLowerCase().replace(/^0+(?=.)/, '');
			else if ((m = L.valid.exec(t))) {
				c.notBefore = parseJavaDate(m[1]);
				c.notAfter = parseJavaDate(m[2]);
				if (!c.notBefore || !c.notAfter) c.validText = t;
			} else if (L.extensions.test(t)) inExt = true;
			else if ((m = /^[^:]+:\s+(.*)$/.exec(t))) {
				// 지문 뒤 항목: 값의 꼴로 (JDK 8 한국어는 이름표가 밀려 있다)
				const v = m[1].trim();
				if (HEX.test(v)) {
					const n = (v.length + 1) / 3;
					if (n === 20) c.sha1 = v;
					else if (n === 32) c.sha256 = v;
				} else if (isSigName(v)) c.sigAlg = v;
				else if (KEY.test(v)) c.keyAlg = v;
				else if (/^[123]$/.test(v)) c.version = +v;
			}
		} else if (/^SubjectAlternativeName \[$/.test(t)) {
			for (i++; i < lines.length && lines[i].trim() !== ']'; i++) {
				const s = /^(DNSName|IPAddress|RFC822Name|URIName|OID|DirectoryName|Other-Name): (.*)$/.exec(lines[i].trim());
				if (s) c.sans.push({ type: { DNSName: 'DNS', IPAddress: 'IP', RFC822Name: 'email', URIName: 'URI', OID: 'RID', DirectoryName: 'DirName', 'Other-Name': 'other' }[s[1]]!, value: s[2] });
			}
		} else if (/^BasicConstraints:\[$/.test(t)) {
			for (i++; i < lines.length && lines[i].trim() !== ']'; i++) {
				const b = /^CA:(true|false)$/.exec(lines[i].trim());
				if (b) c.ca = b[1] === 'true';
			}
		}
	}
	return i;
}

export function parseKeytoolText(text: string): KtDump {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const d: KtDump = { storeType: null, provider: null, count: null, entries: [], certs: [], errors: [], verbose: false };
	let entry: KtEntry | null = null;
	for (let i = 0; i < lines.length; i++) {
		const t = lines[i].trim();
		let m: RegExpExecArray | null;
		if ((m = L.storeType.exec(t))) d.storeType = m[1];
		else if ((m = L.provider.exec(t))) d.provider = m[1];
		else if ((m = L.count.exec(t))) d.count = +(m[1] ?? m[2]);
		else if ((m = L.error.exec(t))) d.errors.push(m[1]);
		else if ((m = L.alias.exec(t))) {
			d.verbose = true;
			entry = { alias: m[1], created: null, type: '', chain: [], fingerprint: null };
			d.entries.push(entry);
		} else if (entry && (m = L.created.exec(t))) entry.created = m[1];
		else if (entry && (m = L.entryType.exec(t))) entry.type = m[1];
		// trustedCertEntry 는 「Certificate[1]:」 없이 바로 「Owner:」 로 시작한다
		else if (L.cert.test(t) || (entry && !entry.chain.length && L.owner.test(t))) {
			const c = newCert();
			i = readCert(lines, L.cert.test(t) ? i + 1 : i, c) - 1;
			// 「인증서[1]:」 바로 뒤에 오류로 끊긴 것(JDK 25 한국어)은 빈 인증서라 넣지 않는다
			if (c.owner === null && c.sha256 === null) continue;
			if (entry) entry.chain.push(c);
			else d.certs.push(c);
		} else if (/^\*{10,}$/.test(t)) entry = null;
		else if ((m = L.listLine.exec(t))) {
			const e: KtEntry = { alias: m[1], created: m[2], type: m[3], chain: [], fingerprint: null };
			const f = L.listFp.exec(lines[i + 1]?.trim() ?? '');
			if (f) ((e.fingerprint = f[1]), i++);
			d.entries.push(e);
		}
	}
	return d;
}

/** 출력에서 알아챈 문제 (keytool 자체 버그·잘린 출력) */
export function keytoolNotices(d: KtDump): string[] {
	const out: string[] = [];
	if (d.errors.some((e) => /IllegalFormatConversionException/.test(e)))
		out.push('keytool 이 인증서를 찍다가 멈췄습니다 (JDK 25 한국어 메시지의 버그: IllegalFormatConversionException). 영어로 다시 찍으세요: keytool -J-Duser.language=en -list -v …');
	else if (d.errors.length) out.push(`keytool 오류: ${d.errors[0]}`);
	if (d.count !== null && d.entries.length < d.count) out.push(`항목이 ${d.count}개라고 했는데 ${d.entries.length}개만 보입니다: 출력이 잘렸을 수 있습니다.`);
	return out;
}
