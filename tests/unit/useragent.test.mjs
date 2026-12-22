import { it } from 'vitest';
// useragent.ts (/accesslog User-Agent 요약): Python ua-parser 1.0 (uap-core) 와 같은 이름·major (tests/fixtures/useragent: make.sh·Docker 시험 useragent)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseUA, summarize } from '../../src/lib/useragent.ts';

const FX = new URL('../fixtures/useragent/', import.meta.url);
const REF = JSON.parse(fs.readFileSync(new URL('ref.json', FX), 'utf8'));
// uap-core 가 Other 로 두지만 우리는 이름을 붙이는 것
const NAMED = { 'Mozilla/5.0 (compatible; Daum/4.1': 'Daum', 'node-fetch/1.0': 'node-fetch', 'ELB-HealthChecker/2.0': 'ELB-HealthChecker', 'kube-probe/1.30': 'kube-probe', 'Prometheus/2.53.0': 'Prometheus', 'Mozilla/5.0 zgrab/0.x': 'zgrab' };

it(`uap-core 와 같은 브라우저·major·OS·OS major (${REF.length}개)`, () => {
	assert.equal(fs.readFileSync(new URL('uas.txt', FX), 'utf8').trim().split('\n').length, REF.length);
	for (const r of REF) {
		const p = parseUA(r.ua);
		const named = Object.entries(NAMED).find(([k]) => r.ua.startsWith(k));
		if (r.browser === 'Other') assert.equal(p.browser, named ? named[1] : 'Other', r.ua);
		else {
			assert.equal(p.browser, r.browser, r.ua);
			assert.equal(p.major ?? null, r.major, r.ua);
		}
		// 봇은 OS 를 보지 않는다 (Googlebot 스마트폰은 uap 가 Android 로 적음)
		if (p.kind === 'bot') continue;
		assert.equal(p.os, r.os, r.ua);
		assert.equal(p.osVersion?.split('.')[0] ?? null, r.osMajor, r.ua);
		// uap 의 Spider 는 우리 봇이나 도구 (Python-urllib·Java 도 uap 는 Spider)
		if (r.device === 'Spider') assert.ok(['bot', 'tool'].includes(p.kind), r.ua);
	}
});

it('기기·종류·앱 안 브라우저', () => {
	const k = (s) => {
		const p = parseUA(s);
		return [p.browser, p.device, p.kind, p.inApp];
	};
	const ua = fs.readFileSync(new URL('uas.txt', FX), 'utf8').split('\n');
	const find = (s) => ua.find((l) => l.includes(s));
	assert.deepEqual(k(find('iPad')), ['Mobile Safari', 'tablet', 'browser', undefined]);
	assert.deepEqual(k(find('SM-X710')), ['Chrome', 'tablet', 'browser', undefined]);
	assert.deepEqual(k(find('KAKAOTALK')), ['Chrome Mobile WebView', 'mobile', 'browser', 'KakaoTalk']);
	assert.deepEqual(k(find('Win64; x64; rv:133')), ['Firefox', 'desktop', 'browser', undefined]);
	assert.deepEqual(k('kube-probe/1.30').slice(0, 3), ['kube-probe', 'other', 'monitor']);
	assert.deepEqual(k('Mozilla/5.0 zgrab/0.x').slice(0, 3), ['zgrab', 'other', 'scanner']);
	assert.deepEqual(k(find('HeadlessChrome')).slice(0, 3), ['HeadlessChrome', 'desktop', 'tool']);
	assert.deepEqual(k('SomeCrawler/3.1 (+https://example.com)').slice(0, 3), ['SomeCrawler', 'other', 'bot']);
	assert.deepEqual(k('-').slice(0, 3), ['Other', 'other', 'unknown']);
});

it('요약: 종류·브라우저·OS·기기별 건수 (많은 순)', () => {
	const s = summarize([
		['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 50],
		['Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1', 30],
		['kube-probe/1.30', 100],
		['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 5]
	]);
	assert.deepEqual(s.kinds, [['monitor', 100], ['browser', 80], ['bot', 5]]);
	assert.deepEqual(s.browsers[0], ['kube-probe 1', 100]);
	assert.deepEqual(s.oses, [['Windows 10', 50], ['iOS 18', 30]]);
	assert.deepEqual(s.devices, [['PC', 50], ['휴대폰', 30]]);
});

it('/accesslog analyze 가 User-Agent 요약을 함께 낸다', async () => {
	const { parseLog, analyze } = await import('../../src/lib/accesslog.ts');
	const line = (ip, ua) => `${ip} - - [23/Dec/2026:10:00:00 +0900] "GET / HTTP/1.1" 200 12 "-" "${ua}"`;
	const log = [
		...Array(3).fill(line('192.0.2.1', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36')),
		line('192.0.2.2', 'kube-probe/1.30'),
		line('192.0.2.3', 'Mozilla/5.0 (compatible; Yeti/1.1; +https://naver.me/spd)')
	].join('\n');
	const a = analyze(parseLog(log));
	assert.deepEqual(a.uaSummary.kinds, [['browser', 3], ['monitor', 1], ['bot', 1]]);
	assert.deepEqual(a.uaSummary.browsers[0], ['Chrome 131', 3]);
});
