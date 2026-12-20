// capture.py 기록을 비교하기 좋게 고친다: 클라이언트마다 알아서 붙이는 헤더는 명령에 없으면 빼고, multipart 는 경계 문자열 대신 부분별로
const CLIENT_DEFAULT = new Set(['content-length', 'transfer-encoding', 'connection', 'upgrade', 'http2-settings', 'keep-alive', 'user-agent', 'accept', 'accept-encoding', 'accept-language', 'sec-fetch-mode']);

/** 서버가 받는 뜻은 같은 퍼센트 인코딩 차이(curl 은 " | 한글 등을 그대로, Java URI 는 %XX, requests 는 [ ] 도 %XX)를 맞춘다.
 * capture.py(http.server)는 요청 줄을 Latin-1 로 읽으므로 글자 하나가 바이트 하나다 */
export function normTarget(t) {
	return t
		.replace(/%[0-9A-Fa-f]{2}|[^A-Za-z0-9\-._~:/?\[\]@!$&'()*+,;=]/g, (c) => (c.length === 3 ? c.toUpperCase() : '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')))
		.replace(/%5B/g, '[')
		.replace(/%5D/g, ']');
}

/** 같은 JSON 값이면 같은 글로 (공백·\u 이스케이프 차이는 서버가 읽는 값이 같다) */
function jsonCanon(buf) {
	try {
		return 'json:' + JSON.stringify(JSON.parse(buf.toString('utf8')));
	} catch {
		return null;
	}
}

function parseMultipart(body, ct) {
	const b = /boundary="?([^";]+)"?/.exec(ct)?.[1];
	if (!b) return { error: 'no boundary' };
	const s = body.toString('latin1');
	const parts = s.split('--' + b).slice(1, -1);
	return parts.map((p) => {
		p = p.replace(/^\r\n/, '').replace(/\r\n$/, '');
		const i = p.indexOf('\r\n\r\n');
		const head = p.slice(0, i).split('\r\n');
		const h = Object.fromEntries(head.map((l) => [l.slice(0, l.indexOf(':')).toLowerCase(), l.slice(l.indexOf(':') + 1).trim()]));
		const cd = Buffer.from(h['content-disposition'] ?? '', 'latin1').toString('utf8');
		const name = /\bname="((?:[^"\\]|\\.)*)"/.exec(cd)?.[1];
		const filename = /\bfilename="((?:[^"\\]|\\.)*)"/.exec(cd)?.[1];
		const r = { name, data: Buffer.from(p.slice(i + 4), 'latin1').toString('base64') };
		if (filename !== undefined) r.filename = filename;
		if (h['content-type']) r.type = h['content-type'];
		return r;
	});
}

/** 한 요청을 비교용으로. explicit: 명령에서 직접 준 헤더 이름(소문자) */
export function norm(rec, explicit) {
	const headers = {};
	for (const [k, v] of rec.headers) {
		const l = k.toLowerCase();
		if (CLIENT_DEFAULT.has(l) && !explicit.has(l)) continue;
		(headers[l] ??= []).push(l === 'content-type' ? v.replace(/;\s*/g, '; ') : v);
	}
	const sorted = Object.fromEntries(Object.entries(headers).sort(([a], [b]) => (a < b ? -1 : 1)));
	const body = Buffer.from(rec.body, 'base64');
	const ct = headers['content-type']?.[0] ?? '';
	const out = { method: rec.method, target: normTarget(rec.target), headers: sorted };
	if (/^multipart\/form-data/i.test(ct)) {
		sorted['content-type'] = ['multipart/form-data'];
		out.parts = parseMultipart(body, ct);
	} else out.body = (/json/i.test(ct) && jsonCanon(body)) || body.toString('base64');
	return out;
}

export function byCase(log) {
	const m = {};
	for (const r of log) (m[r.case] ??= []).push(r);
	return m;
}
