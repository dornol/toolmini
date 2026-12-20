import { it } from 'vitest';
// qr.ts 로 만든 QR(PNG·SVG)을 실제 디코더 zbar 0.23·ZXing 3.5.3 이 읽은 결과(tests/fixtures/qr, run.sh·Docker 시험 qr 이 만듦)와 맞춘다:
// 글이 그대로 나오고, ZXing ResultParser(안드로이드 스캐너가 쓰는 해석기)가 Wi-Fi·vCard·mailto·SMS 의 특수 문자를 제대로 푼다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as Q from '../../src/lib/qr.ts';
import { CASES } from '../fixtures/qr/gen.mjs';

const FX = new URL('../fixtures/qr/', import.meta.url);
const ZX = JSON.parse(fs.readFileSync(new URL('zxing.json', FX), 'utf8'));
const ZB = Object.fromEntries(fs.readFileSync(new URL('zbar.tsv', FX), 'utf8').trim().split('\n').map((l) => l.split('\t')).map(([k, h]) => [k, Buffer.from(h ?? '', 'hex').toString('utf8').replace(/\n$/, '')]));

it('모든 사례(PNG·SVG)를 zbar·ZXing 이 만든 글 그대로 읽었다', () => {
	assert.equal(CASES.length, 14);
	for (const [id, , text] of CASES)
		for (const k of [`${id}.png`, `${id}.svg.png`]) {
			assert.equal(ZX[k].text, text, `${k} ZXing`);
			assert.equal(ZB[k], text, `${k} zbar`);
		}
});

it('Wi-Fi: ZXing 해석 = 우리 parseWifi (\\ ; , : " 이스케이프, 숨김, 비밀번호 없음)', () => {
	for (const [id, , text] of CASES.filter(([id]) => id.startsWith('wifi'))) {
		const z = ZX[`${id}.png`].parsed;
		const o = Q.parseWifi(text);
		assert.deepEqual({ ssid: o.ssid, password: o.password, auth: o.auth, hidden: o.hidden }, { ssid: z.ssid, password: z.password ?? '', auth: z.auth, hidden: z.hidden }, id);
	}
	assert.equal(ZX['wifi-wpa.png'].parsed.ssid, 'my;net,"x":\\');
});

it('vCard·mailto·tel·SMS: ZXing 이 뜻대로 푼다 (쉼표·세미콜론·줄바꿈·& 포함)', () => {
	assert.deepEqual(ZX['vcard.png'].parsed, {
		type: 'ADDRESSBOOK', names: ['홍길동'], org: '툴미니, 주식회사', title: '개발팀; 팀장', phones: ['010-01234567'], emails: ['gildong@example.com'],
		urls: ['https://example.com'], addresses: ['서울특별시 중구 세종대로 110, 3층'], note: '첫 줄\n둘째 줄, 끝'
	});
	assert.deepEqual(ZX['mailto.png'].parsed, { type: 'EMAIL_ADDRESS', tos: ['team@example.com'], subject: '회의 안내 & 일정', body: '내일 10시\n회의실 A' });
	assert.deepEqual(ZX['tel.png'].parsed, { type: 'TEL', number: '+821001234567' });
	assert.deepEqual(ZX['sms.png'].parsed, { type: 'SMS', numbers: ['01001234567'], body: '도착: 5분 후, 감사합니다' });
});
