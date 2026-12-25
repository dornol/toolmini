import { it } from 'vitest';
// 진단 탭(diag-tabs.mjs)의 파서·알림과 홈 감지는 덜 붙인 입력에도 죽지 않는다: 예시(정답 자료)를 아무 데서나 자르고, 줄을 빼고, 섞고, 다른 탭 자료를 넣어도
// 예외 없이 null 이나 결과를 낸다 (탭에서 예외가 나면 화면 전체가 멈춘다)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { detect } from '../../src/lib/detect.ts';
import { makeVariants, ODD } from './fuzz.mjs';
import { TABS as T, SAMPLE_FILES, readSample } from './diag-tabs.mjs';

const TABS = Object.fromEntries(Object.entries(T).map(([k, v]) => [k, v.hints]));
const SAMPLES = Object.fromEntries(Object.keys(SAMPLE_FILES).map((k) => [k, readSample(k)]));
const N = Object.keys(TABS).length;
const variants = makeVariants();

it(`예시를 자르고·빼고·섞어도 ${N} 탭의 파서·알림이 예외를 내지 않는다`, () => {
	for (const [key, text] of Object.entries(SAMPLES))
		for (const [i, v] of variants(text).entries())
			assert.doesNotThrow(() => TABS[key](v), `${key} #${i}: ${JSON.stringify(v.slice(0, 80))}`);
});

// 탭마다 정답 자료 폴더의 모든 출력 파일 (배포판·버전·옵션별): 예시 하나보다 꼴이 다양하다
const FILES = Object.entries(T).flatMap(([k, { dir: d }]) => {
	const dir = new URL(`../fixtures/${d}/`, import.meta.url);
	return fs.readdirSync(dir).filter((f) => !/\.(sh|py|java|conf|c|mjs)$/.test(f)).map((f) => [k, `${d}/${f}`, fs.readFileSync(new URL(f, dir), 'utf8')]);
});

it('정답 자료 파일 수백 개를 모두 자르고·빼고·섞어도 그 탭의 파서·알림이 예외를 내지 않는다', () => {
	assert.ok(FILES.length >= 400, String(FILES.length));
	for (const [key, file, text] of FILES)
		for (const [i, v] of variants(text).entries()) assert.doesNotThrow(() => TABS[key](v), `${file} #${i}: ${JSON.stringify(v.slice(0, 80))}`);
});

it('다른 탭의 예시를 넣어도 (그리고 이상한 글자도) 예외 없이 끝난다', () => {
	for (const key of Object.keys(TABS))
		for (const t of [...Object.values(SAMPLES), ...ODD]) assert.doesNotThrow(() => TABS[key](t), `${key} ← ${JSON.stringify(t.slice(0, 60))}`);
});

it('홈 감지도 잘린 예시에 예외가 없고, 앞쪽 절반만 붙여도 대부분 같은 탭을 짚는다', () => {
	let same = 0;
	for (const [key, text] of Object.entries(SAMPLES)) {
		for (const v of variants(text)) assert.doesNotThrow(() => detect(v), key);
		const half = text.split('\n').slice(0, Math.max(3, Math.ceil(text.split('\n').length / 2))).join('\n');
		const top = detect(half)[0];
		if (top && top.slug === (T[key].slug ?? 'server-tools') && top.target === key) same++;
	}
	assert.ok(same >= N - 2, `${same}/${N}`);
});
