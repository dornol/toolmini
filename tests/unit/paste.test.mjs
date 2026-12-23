import { it } from 'vitest';
// 홈 「아무거나 붙여 넣기」 → 추천 → 도구 화면: tests/fixtures/paste/make-browser.sh 가 세 브라우저에서 남긴 저장본을 check.mjs 로 판정
// (추천 목록은 detect.ts, UA 표는 parseUA, 진법은 radix.ts, MIME 은 mime.ts 계산과 같아야 한다). 다시 받는 것은 Docker 시험 paste
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkBrowsers, BROWSERS } from '../fixtures/paste/check.mjs';
import { CASES } from '../fixtures/paste/cases.mjs';

const FX = new URL('../fixtures/paste/', import.meta.url).pathname;

it('저장본: 세 브라우저가 같고 화면 값이 라이브러리 계산과 같다', () => {
	const c = checkBrowsers(FX);
	assert.equal(Object.keys(c.cases).length, CASES.length);
});

it('판정이 틀린 저장본을 잡는다 (브라우저 차이·추천 순서·UA 칸·진법 값·남은 handoff)', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-paste-'));
	const load = () => Object.fromEntries(BROWSERS.map((b) => [b, JSON.parse(fs.readFileSync(path.join(FX, `browser-${b}.json`), 'utf8'))]));
	const save = (all) => {
		for (const b of BROWSERS) fs.writeFileSync(path.join(dir, `browser-${b}.json`), JSON.stringify(all[b]));
	};
	const breaks = [
		(all) => (all.webkit.cases['ua-many'].tool.rows[0][2] = '17'),
		(all) => BROWSERS.forEach((b) => all[b].cases['ua-many'].tool.rows[0].splice(2, 1, '17')),
		(all) => BROWSERS.forEach((b) => all[b].cases['radix-bin'].tool.rows[2].splice(1, 1, '179')),
		(all) => BROWSERS.forEach((b) => all[b].cases['radix-oct'].tool.inView = false),
		(all) => BROWSERS.forEach((b) => all[b].cases['mime-header'].tool.query = 'Content-Type: application/json;charset=UTF-8'),
		(all) => BROWSERS.forEach((b) => all[b].cases['otp-secret'].handoffLeft = '{}'),
		(all) => BROWSERS.forEach((b) => all[b].cases['list-dups'].home.items[0].sure = '아마'),
		(all) => BROWSERS.forEach((b) => all[b].cases['ua-crlf-blank'].tool.rows.push(all[b].cases['ua-crlf-blank'].tool.rows[0])),
		(all) => BROWSERS.forEach((b) => all[b].errors.push('x')),
		(all) => BROWSERS.forEach((b) => delete all[b].cases.plain)
	];
	try {
		for (const [i, f] of breaks.entries()) {
			const all = load();
			f(all);
			save(all);
			assert.throws(() => checkBrowsers(dir), assert.AssertionError, `고장 ${i} 를 못 잡음`);
		}
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
