/** QR 행렬 생성·렌더링, 그리고 QR에 넣는 표준 데이터 포맷(Wi-Fi, vCard 등) */
import QRCode from 'qrcode';

export type Ecc = 'L' | 'M' | 'Q' | 'H';
export const ECC_INFO: Record<Ecc, string> = { L: '약 7% 복구', M: '약 15% 복구', Q: '약 25% 복구', H: '약 30% 복구' };

export type QrMatrix = { size: number; data: Uint8Array; version: number; mode: string };

/** 가장 큰 QR(버전 40·오류 정정 L)에 숫자만 넣어도 7089자: 이보다 길면 라이브러리가 조각 그래프를 다 만든 뒤에야 실패해(2만 줄에 1.4초) 먼저 막는다 */
export const QR_MAX_CHARS = 7089;

export function makeQr(text: string, ecc: Ecc): QrMatrix {
	if (text.length > QR_MAX_CHARS) throw new Error('The amount of data is too big to be stored in a QR Code');
	const q = QRCode.create(text, { errorCorrectionLevel: ecc });
	return {
		size: q.modules.size,
		data: q.modules.data,
		version: q.version,
		mode: [...new Set(q.segments.map((s: { mode: { id: string } }) => s.mode.id))].join('+')
	};
}

export type RenderOpts = { margin: number; fg: string; bg: string; transparent: boolean };

/** 연속된 검은 모듈을 가로로 묶어 path 하나로 만든다 (파일이 작고 이음새가 안 생김) */
export function qrToSvg(m: QrMatrix, o: RenderOpts, logo?: { href: string; ratio: number }): string {
	const n = m.size + o.margin * 2;
	let d = '';
	for (let y = 0; y < m.size; y++) {
		let x = 0;
		while (x < m.size) {
			if (!m.data[y * m.size + x]) {
				x++;
				continue;
			}
			const start = x;
			while (x < m.size && m.data[y * m.size + x]) x++;
			d += `M${start + o.margin} ${y + o.margin}h${x - start}v1h-${x - start}z`;
		}
	}
	const bg = o.transparent ? '' : `<rect width="${n}" height="${n}" fill="${o.bg}"/>`;
	let logoSvg = '';
	if (logo) {
		const s = n * logo.ratio;
		const p = (n - s) / 2;
		const pad = s * 0.08;
		logoSvg = `<rect x="${p - pad}" y="${p - pad}" width="${s + pad * 2}" height="${s + pad * 2}" rx="${pad}" fill="${o.transparent ? '#fff' : o.bg}"/><image href="${logo.href}" x="${p}" y="${p}" width="${s}" height="${s}" preserveAspectRatio="xMidYMid meet"/>`;
	}
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges">${bg}<path fill="${o.fg}" d="${d}"/>${logoSvg}</svg>`;
}

export function qrToCanvas(canvas: HTMLCanvasElement, m: QrMatrix, o: RenderOpts, px: number, logo?: { img: HTMLImageElement; ratio: number }) {
	const n = m.size + o.margin * 2;
	// 모듈 하나가 정수 픽셀이 되도록 맞춰 흐릿해지지 않게 한다
	const scale = Math.max(1, Math.floor(px / n));
	const size = scale * n;
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d')!;
	ctx.clearRect(0, 0, size, size);
	if (!o.transparent) {
		ctx.fillStyle = o.bg;
		ctx.fillRect(0, 0, size, size);
	}
	ctx.fillStyle = o.fg;
	for (let y = 0; y < m.size; y++)
		for (let x = 0; x < m.size; x++) if (m.data[y * m.size + x]) ctx.fillRect((x + o.margin) * scale, (y + o.margin) * scale, scale, scale);
	if (logo) {
		const s = size * logo.ratio;
		const p = (size - s) / 2;
		const pad = s * 0.08;
		ctx.fillStyle = o.transparent ? '#fff' : o.bg;
		ctx.beginPath();
		ctx.roundRect(p - pad, p - pad, s + pad * 2, s + pad * 2, pad);
		ctx.fill();
		const r = Math.min(s / logo.img.width, s / logo.img.height);
		const w = logo.img.width * r;
		const h = logo.img.height * r;
		ctx.drawImage(logo.img, p + (s - w) / 2, p + (s - h) / 2, w, h);
	}
	return size;
}

// ── 데이터 포맷 ─────────────────────────────────

/** Wi-Fi QR (ZXing 표준): \ ; , : " 는 백슬래시로 이스케이프 */
const wifiEsc = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');

export type WifiAuth = 'WPA' | 'WEP' | 'nopass';
export function wifiPayload(ssid: string, password: string, auth: WifiAuth, hidden: boolean) {
	let s = `WIFI:T:${auth};S:${wifiEsc(ssid)};`;
	if (auth !== 'nopass') s += `P:${wifiEsc(password)};`;
	if (hidden) s += 'H:true;';
	return s + ';';
}

export function parseWifi(s: string): { ssid: string; password: string; auth: string; hidden: boolean } | null {
	if (!/^WIFI:/i.test(s)) return null;
	const fields: Record<string, string> = {};
	const body = s.slice(5);
	let key = '';
	let val = '';
	let inKey = true;
	for (let i = 0; i < body.length; i++) {
		const c = body[i];
		if (c === '\\' && i + 1 < body.length) {
			if (inKey) key += body[++i];
			else val += body[++i];
		} else if (inKey && c === ':') inKey = false;
		else if (!inKey && c === ';') {
			fields[key.toUpperCase()] = val;
			key = '';
			val = '';
			inKey = true;
		} else if (inKey) key += c;
		else val += c;
	}
	return { ssid: fields.S ?? '', password: fields.P ?? '', auth: fields.T || 'nopass', hidden: fields.H === 'true' };
}

/** vCard 3.0: , ; \ 와 줄바꿈 이스케이프 */
const vEsc = (s: string) => s.replace(/([\\,;])/g, '\\$1').replace(/\n/g, '\\n');

export type Contact = { name: string; org: string; title: string; phone: string; email: string; url: string; address: string; note: string };
export function vcardPayload(c: Contact) {
	const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:${vEsc(c.name)};;;;`, `FN:${vEsc(c.name)}`];
	if (c.org) lines.push(`ORG:${vEsc(c.org)}`);
	if (c.title) lines.push(`TITLE:${vEsc(c.title)}`);
	if (c.phone) lines.push(`TEL;TYPE=CELL:${c.phone.replace(/\s/g, '')}`);
	if (c.email) lines.push(`EMAIL:${c.email}`);
	if (c.url) lines.push(`URL:${c.url}`);
	if (c.address) lines.push(`ADR:;;${vEsc(c.address)};;;;`);
	if (c.note) lines.push(`NOTE:${vEsc(c.note)}`);
	lines.push('END:VCARD');
	return lines.join('\r\n');
}

export function mailtoPayload(to: string, subject: string, body: string) {
	const q = [subject && `subject=${encodeURIComponent(subject)}`, body && `body=${encodeURIComponent(body)}`].filter(Boolean).join('&');
	return `mailto:${to}${q ? '?' + q : ''}`;
}

export const telPayload = (n: string) => `tel:${n.replace(/[^\d+]/g, '')}`;
export const smsPayload = (n: string, body: string) => `SMSTO:${n.replace(/[^\d+]/g, '')}:${body}`;
