// qr.ts 로 사례마다 QR 을 만들어 <dir>/<id>.png(모듈 8px, 여백 4)·<id>.svg 와 cases.tsv(id, ecc, payload hex)를 쓴다 (vitest 안에서 부름)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as Q from '../../../src/lib/qr.ts';

export const CASES = [
	['ascii-L', 'L', 'HELLO TOOLMINI 123'],
	['numeric-M', 'M', '01234567890123456789012345678901234567890'],
	['url-Q', 'Q', 'https://toolmini.test/path?q=%ED%95%9C&x=1#frag'],
	['korean-H', 'H', '안녕하세요, 한글 QR 코드입니다 😀'],
	['mixed-M', 'M', 'Order ORD-000123 금액 12,000원\n둘째 줄'],
	['long-L', 'L', 'x'.repeat(1500) + '끝'],
	['wifi-wpa', 'M', Q.wifiPayload('my;net,"x":\\', 'p@ss;w,o:r"d\\', 'WPA', false)],
	['wifi-hidden', 'M', Q.wifiPayload('사무실 와이파이', '비밀번호123', 'WPA', true)],
	['wifi-open', 'M', Q.wifiPayload('Guest', '', 'nopass', false)],
	['wifi-wep', 'M', Q.wifiPayload('OldNet', '0123456789', 'WEP', false)],
	['vcard', 'M', Q.vcardPayload({ name: '홍길동', org: '툴미니, 주식회사', title: '개발팀; 팀장', phone: '010-0123 4567', email: 'gildong@example.com', url: 'https://example.com', address: '서울특별시 중구 세종대로 110, 3층', note: '첫 줄\n둘째 줄, 끝' })],
	['mailto', 'M', Q.mailtoPayload('team@example.com', '회의 안내 & 일정', '내일 10시\n회의실 A')],
	['tel', 'L', Q.telPayload('+82 10-0123-4567')],
	['sms', 'L', Q.smsPayload('010-0123-4567', '도착: 5분 후, 감사합니다')]
];

function png(m, scale = 8, margin = 4) {
	const n = (m.size + margin * 2) * scale;
	const raw = Buffer.alloc((n + 1) * n, 255);
	for (let y = 0; y < n; y++) {
		raw[y * (n + 1)] = 0;
		for (let x = 0; x < n; x++) {
			const mx = Math.floor(x / scale) - margin, my = Math.floor(y / scale) - margin;
			if (mx >= 0 && my >= 0 && mx < m.size && my < m.size && m.data[my * m.size + mx]) raw[y * (n + 1) + 1 + x] = 0;
		}
	}
	const chunk = (t, d) => {
		const b = Buffer.alloc(8 + d.length + 4);
		b.writeUInt32BE(d.length, 0);
		b.write(t, 4);
		d.copy(b, 8);
		b.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(t), d])) >>> 0, 8 + d.length);
		return b;
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(n, 0);
	ihdr.writeUInt32BE(n, 4);
	ihdr[8] = 8; // 8비트 회색조
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export function writeGen(dir) {
	fs.mkdirSync(dir, { recursive: true });
	const lines = [];
	for (const [id, ecc, text] of CASES) {
		const m = Q.makeQr(text, ecc);
		fs.writeFileSync(path.join(dir, `${id}.png`), png(m));
		fs.writeFileSync(path.join(dir, `${id}.svg`), Q.qrToSvg(m, { margin: 4, fg: '#000', bg: '#fff', transparent: false }));
		lines.push([id, ecc, m.version, Buffer.from(text).toString('hex')].join('\t'));
	}
	fs.writeFileSync(path.join(dir, 'cases.tsv'), lines.join('\n') + '\n');
}
