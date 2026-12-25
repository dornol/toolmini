// openssl x509 -text · openssl req -text 출력(PEM 이 없는 것) 읽기. 글로 적힌 항목만 있어 서명 확인·지문·체인은 못 한다.
// OpenSSL 3·1.1·LibreSSL 의 출력 차이: 이름 구분(C=KR / C = KR), 들여쓰기(LibreSSL 은 첫 Signature Algorithm 이 4칸,
// 1.1 은 CSR 의 Requested Extensions 가 Attributes 와 같은 깊이), 키 줄(RSA Public-Key: / Public-Key: / ED25519 Public-Key:)
// 개인 키 숫자 출력(openssl rsa|ec|pkey -text)은 여기서 읽지 않는다: 남에게 보내면 안 되는 값이라 /mask 가 가린다 (PRIVATE_DUMP)

export type TextName = { type: string; value: string };
export type TextDump = {
	kind: 'certificate' | 'csr';
	version: number | null;
	/** 16진 소문자, 콜론 없이 */
	serial: string | null;
	sigAlg: string | null;
	issuer: string | null;
	subject: string;
	notBefore: Date | null;
	notAfter: Date | null;
	keyAlg: string | null;
	keyBits: number | null;
	curve: string | null;
	sans: TextName[];
	keyUsage: string[];
	extKeyUsage: string[];
	ca: boolean | null;
	pathLen: number | null;
	extensions: { name: string; critical: boolean; value: string }[];
};

const HEAD = /^(Certificate|Certificate Request):[ \t]*$/m;
/** openssl -text 출력의 머리 줄과 그 아래 Data: (글 앞뒤에 다른 말이 있어도) */
export const isOpensslText = (text: string) => /^(?:Certificate|Certificate Request):[ \t]*\r?\n[ \t]+Data:[ \t]*$/m.test(text);
/** 개인 키를 숫자로 풀어 쓴 출력 (openssl rsa|ec|pkey|dsa|dh -text): 머리 줄 */
export const PRIVATE_DUMP = /^(?:(?:RSA |ED25519 |ED448 |X25519 |X448 |DSA |)Private-Key:(?: \(\d+ bit(?:, \d+ primes)?\))?)[ \t]*$/m;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 「Mar 24 23:12:58 2027 GMT」: 브라우저마다 Date.parse 가 받는 꼴이 달라 손으로 */
export function parseTextDate(s: string): Date | null {
	const m = /^([A-Z][a-z]{2}) +(\d{1,2}) (\d\d):(\d\d):(\d\d)(?:\.\d+)? (\d{4})(?: GMT)?$/.exec(s.trim());
	const mon = m ? MONTHS.indexOf(m[1]) : -1;
	return m && mon >= 0 ? new Date(Date.UTC(+m[6], mon, +m[2], +m[3], +m[4], +m[5])) : null;
}

/**
 * 「C = KR, O = A」(1.1) 를 「C=KR, O=A」(3) 로: 구분 쉼표 뒤의 「이름 = 」만. 여러 값 RDN 의 「 + 」는 「+」로.
 * LibreSSL 은 짧은 대문자 이름(C·CN·OU) 앞에만 「, 」를 쓰고 나머지(emailAddress·serialNumber·UID 등)는 「/」로 붙여 쓴다: 그 「/」를 「, 」로
 */
export const normName = (s: string) =>
	s
		.trim()
		.replace(/(^|, |\+ ?)([A-Za-z][\w.-]*) = /g, '$1$2=')
		// 여러 값 RDN: 3·1.1 은 「OU=A + OU=B」, x509.ts 는 「OU=A+OU=B」
		.replace(/ \+ (?=[A-Za-z][\w.-]*=|\d+(?:\.\d+)+=)/g, '+')
		.replace(/\/(?=(?:[a-z][A-Za-z0-9]*|[A-Z]{3,}[A-Za-z0-9]*|\d+(?:\.\d+)+)=)/g, ', ');
/** 공개 키 알고리즘 이름을 x509.ts 와 같게 */
export const keyName = (alg: string | null) => (alg ? ({ rsaEncryption: 'RSA', 'id-ecPublicKey': 'EC', ED25519: 'Ed25519', ED448: 'Ed448', dsaEncryption: 'DSA', rsassaPss: 'RSASSA-PSS' }[alg] ?? alg) : null);

/** SAN 줄: 「DNS:a, IP Address:192.0.2.1, email:x@y, URI:https://…」 */
function parseSans(v: string): TextName[] {
	const out: TextName[] = [];
	for (const part of v.split(/, (?=(?:DNS|IP Address|email|URI|DirName|othername|Registered ID|RID|EdiPartyName|X400Name):)/)) {
		const m = /^([^:]+):(.*)$/.exec(part.trim());
		if (!m) continue;
		const type = { 'IP Address': 'IP', 'Registered ID': 'RID', othername: 'other' }[m[1]] ?? m[1];
		out.push({ type, value: type === 'IP' ? normIp(m[2]) : m[2] });
	}
	return out;
}
/** openssl 은 IPv6 을 「2001:DB8:0:0:0:0:0:1」 로 쓴다: 소문자·가장 긴 0 칸 줄이기 (RFC 5952) */
export function normIp(s: string): string {
	if (!s.includes(':')) return s;
	const parts = s.toLowerCase().split(':').map((p) => p.replace(/^0+(?=.)/, ''));
	if (parts.length !== 8) return s.toLowerCase();
	let best = -1, len = 0;
	for (let i = 0; i < 8; ) {
		let j = i;
		while (j < 8 && parts[j] === '0') j++;
		if (j - i > len && j - i > 1) ((best = i), (len = j - i));
		i = j > i ? j : i + 1;
	}
	if (best < 0) return parts.join(':');
	return parts.slice(0, best).join(':') + '::' + parts.slice(best + len).join(':');
}

const indent = (l: string) => /^[ \t]*/.exec(l)![0].replace(/\t/g, '        ').length;

function parseOne(kind: TextDump['kind'], lines: string[]): TextDump {
	const d: TextDump = { kind, version: null, serial: null, sigAlg: null, issuer: null, subject: '', notBefore: null, notAfter: null, keyAlg: null, keyBits: null, curve: null, sans: [], keyUsage: [], extKeyUsage: [], ca: null, pathLen: null, extensions: [] };
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const t = line.trim();
		let m: RegExpExecArray | null;
		if ((m = /^Version: (\d+)/.exec(t))) d.version = +m[1];
		else if ((m = /^Serial Number:\s*(.*)$/.exec(t))) {
			// 짧으면 「28772997619311 (0x1a2b3c4d5e6f)」, 길면 다음 줄에 「5a:0b:…」 (음수면 「(Negative)」)
			let v = m[1];
			if (!v && i + 1 < lines.length) v = lines[++i].trim();
			const hx = /\(0x([0-9a-f]+)\)/i.exec(v)?.[1] ?? (/^[0-9a-f]{2}(?::[0-9a-f]{2})*$/i.test(v) ? v.replace(/:/g, '') : null);
			d.serial = hx ? hx.toLowerCase().replace(/^0+(?=.)/, '') : null;
		} else if ((m = /^Signature Algorithm: (.+)$/.exec(t))) d.sigAlg ??= m[1];
		else if ((m = /^Issuer: ?(.*)$/.exec(t))) d.issuer = normName(m[1]);
		else if ((m = /^Subject: ?(.*)$/.exec(t))) d.subject = normName(m[1]);
		else if ((m = /^Not Before: ?(.+)$/.exec(t))) d.notBefore = parseTextDate(m[1]);
		else if ((m = /^Not After ?: ?(.+)$/.exec(t))) d.notAfter = parseTextDate(m[1]);
		else if ((m = /^Public Key Algorithm: (.+)$/.exec(t))) d.keyAlg = m[1];
		else if ((m = /^(?:RSA |DSA |EC |ED25519 |ED448 )?Public-Key: ?(?:\((\d+) bit\))?$/.exec(t))) d.keyBits = m[1] ? +m[1] : d.keyBits;
		else if ((m = /^NIST CURVE: (.+)$/.exec(t))) d.curve = m[1];
		else if ((m = /^ASN1 OID: (.+)$/.exec(t))) d.curve ??= m[1];
		else if (/^(?:X509v3 extensions|Requested Extensions):$/.test(t)) {
			// 아래 첫 줄의 깊이가 확장 이름 줄의 깊이, 더 깊은 줄은 값. 그보다 얕아지면 끝
			// CRL Distribution Points 처럼 값 끝에 빈 줄을 두는 것이 있다: 빈 줄 다음 줄이 이 깊이 이상이면 이어진다
			const h = i + 1 < lines.length ? indent(lines[i + 1]) : 0;
			const deep = (k: number, min: number) => {
				while (k < lines.length && !lines[k].trim()) k++;
				return k < lines.length && indent(lines[k]) >= min;
			};
			for (i++; i < lines.length && (lines[i].trim() ? indent(lines[i]) >= h : deep(i, h)); ) {
				if (!lines[i].trim()) {
					i++;
					continue;
				}
				const hm = /^(.+?):\s*(critical)?\s*$/.exec(lines[i].trim());
				const name = hm ? hm[1] : lines[i].trim();
				const vals: string[] = [];
				for (i++; i < lines.length && (lines[i].trim() ? indent(lines[i]) > h : deep(i, h + 1)); i++) if (lines[i].trim()) vals.push(lines[i].trim());
				d.extensions.push({ name, critical: !!hm?.[2], value: vals.join('\n') });
			}
			i--;
		}
	}
	// Ed25519·Ed448 은 비트 수를 쓰지 않는다
	if (d.keyBits === null && /^ED25519$/i.test(d.keyAlg ?? '')) d.keyBits = 256;
	if (d.keyBits === null && /^ED448$/i.test(d.keyAlg ?? '')) d.keyBits = 456;
	for (const e of d.extensions) {
		const n = e.name.replace(/^X509v3 /, '');
		if (n === 'Subject Alternative Name') d.sans = parseSans(e.value.replace(/\n/g, ', '));
		else if (n === 'Key Usage') d.keyUsage = e.value.split(/,\s*/).filter(Boolean);
		else if (n === 'Extended Key Usage') d.extKeyUsage = e.value.split(/,\s*/).filter(Boolean);
		else if (n === 'Basic Constraints') {
			d.ca = /CA:TRUE/.test(e.value);
			const p = /pathlen:(\d+)/.exec(e.value);
			d.pathLen = p ? +p[1] : null;
		}
	}
	return d;
}

/** 글 속의 인증서·CSR 텍스트 출력 모두 (체인을 -text 로 차례로 찍은 것도) */
export function parseOpensslText(text: string): TextDump[] {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const out: TextDump[] = [];
	for (let i = 0; i < lines.length; i++) {
		const m = HEAD.exec(lines[i]);
		if (!m || lines[i] !== m[0] || !/^[ \t]+Data:\s*$/.test(lines[i + 1] ?? '')) continue;
		let j = i + 1;
		// 다음 머리 줄이나 PEM 이 나오기 전까지 (들여쓴 줄과 빈 줄)
		while (j < lines.length && (/^[ \t]/.test(lines[j]) || !lines[j].trim()) && !(lines[j].trim() === '' && j + 1 < lines.length && !/^[ \t]/.test(lines[j + 1]) && lines[j + 1].trim())) j++;
		out.push(parseOne(m[1] === 'Certificate' ? 'certificate' : 'csr', lines.slice(i + 1, j)));
		i = j - 1;
	}
	return out;
}
