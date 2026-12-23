import { it } from 'vitest';
// emoji.ts: 글자 길이·바이트·이스케이프를 Java 21·Python 3.13(+regex)·MySQL 8.4 에서 잰 것과 (tests/fixtures/emoji/make.sh),
// 이모지 자료(emoji-test.txt·CLDR, scripts/emoji.mjs)의 피부색 틀이 유니코드의 fully-qualified 변형과 같은지, 찾기
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../../src/lib/emoji.ts';
import { SAMPLES } from '../fixtures/emoji/cases.mjs';

const FX = 'tests/fixtures/emoji/';
const tsv = (f) => fs.readFileSync(FX + f, 'utf8').trim().split('\n').map((l) => l.split('\t'));
const hex = (s) => Buffer.from(s).toString('hex');

it('Java·Python 에 넣은 리터럴(literals.json)이 지금 코드의 이스케이프와 같다 (그래야 아래 「같은 문자열」 판정이 지금 코드에 대한 것)', () => {
	const lit = JSON.parse(fs.readFileSync(FX + 'literals.json', 'utf8'));
	assert.equal(lit.length, SAMPLES.length);
	for (const [i, s] of SAMPLES.entries()) {
		const esc = Object.fromEntries(E.charInfo(s).escapes.map((e) => [e.label, e.value]));
		assert.deepEqual(lit[i], { hex: hex(s), java: esc['Java·Kotlin (UTF-16)'], python: esc['Python·C# (\\U)'] }, s);
	}
	// BMP 밖 글자는 Java 에서 서로게이트 둘, Python 에서 \U 8자리
	assert.ok(lit.some((x) => /\\uD83D\\uDE00/.test(x.java)));
	assert.ok(lit.some((x) => /\\U0001F600/.test(x.python)));
});

it('Java 21: 우리 Java 이스케이프가 같은 문자열, length·codePointCount·UTF-8·BreakIterator 글자 수', () => {
	const rows = tsv('ref-java.tsv');
	assert.equal(rows.length, SAMPLES.length);
	for (const [i, s] of SAMPLES.entries()) {
		const [h, same, len, cps, u8, g] = rows[i];
		const c = E.charInfo(s);
		assert.equal(h, hex(s));
		assert.equal(same, 'true', `${s} Java 리터럴`);
		assert.deepEqual([+len, +cps, +u8, +g], [s.length, c.codePoints.length, c.utf8.length, c.graphemes], s);
	}
	assert.match(fs.readFileSync(FX + 'versions.txt', 'utf8'), /^openjdk version "21[\s\S]*Python 3\.13[\s\S]*mysql {2}Ver 8\.4/);
});

it('Python 3.13: 우리 \\U 이스케이프가 같은 문자열, len·UTF-16·UTF-8·regex \\X', () => {
	for (const [i, [h, same, len, u16, u8, g]] of tsv('ref-python.tsv').entries()) {
		const s = SAMPLES[i];
		const c = E.charInfo(s);
		assert.equal(h, hex(s));
		assert.equal(same, 'True', `${s} Python 리터럴`);
		assert.deepEqual([+len, +u16, +u8, +g], [c.codePoints.length, c.utf16.length, c.utf8.length, c.graphemes], s);
	}
});

it('MySQL 8.4: 4바이트 글자가 있으면 utf8mb3 열에 못 넣음(ERROR 1366), CHAR_LENGTH·LENGTH', () => {
	for (const [i, [h, r, l]] of tsv('ref-mysql.tsv').entries()) {
		const s = SAMPLES[i];
		const c = E.charInfo(s);
		assert.equal(h, hex(s));
		assert.equal(r === 'ok', c.mysqlUtf8mb3, `${s}: ${r}`);
		if (r !== 'ok') assert.equal(r, 'ERROR 1366');
		const v = Object.fromEntries(c.lengths.map((x) => [x.label, x.value]));
		assert.equal(l, `${v['MySQL CHAR_LENGTH (utf8mb4)']} ${v['UTF-8 바이트 (MySQL LENGTH)']}`, s);
	}
});

it('JS 이스케이프·HTML·URL 이 원래 글자로 돌아온다', () => {
	for (const s of SAMPLES) {
		const esc = Object.fromEntries(E.charInfo(s).escapes.map((e) => [e.label, e.value]));
		assert.equal(eval(`"${esc['JavaScript·TypeScript']}"`), s, s);
		assert.equal(JSON.parse(`"${esc['UTF-16 \\u (JSON)']}"`), s, s);
		assert.equal(decodeURIComponent(esc['URL (퍼센트)']), s);
		assert.equal(esc['HTML'].replace(/&#x([0-9A-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16))), s);
	}
	assert.equal(E.charInfo('😀').escapes.find((e) => e.label === 'CSS content').value, '\\1F600');
});

it('이모지 자료: 1923개 모두 한국어 이름, 피부색 틀 × 5 = 유니코드의 같은 피부색 fully-qualified 변형 전부', async () => {
	const d = await E.loadEmoji();
	assert.match(d.version, /^\d+\.\d+$/, '자료 갱신(refresh-data.yml)으로 버전이 바뀌어도 통과');
	assert.ok(d.list.length >= 1900, `${d.list.length}`);
	assert.ok(d.list.every((x) => x.ko && x.en));
	assert.deepEqual(d.groups, Object.keys(E.GROUP_KO));
	const toned = new Set(fs.readFileSync(FX + 'toned.txt', 'utf8').trim().split('\n'));
	const made = new Set();
	for (const x of d.list.filter((x) => x.tone)) for (const t of E.TONES.slice(1)) made.add(E.withTone(x, t.mod));
	assert.equal(made.size, toned.size);
	for (const m of made) assert.ok(toned.has(m), m);
	const hands = d.list.find((x) => x.e === '🧑‍🤝‍🧑');
	assert.equal(E.withTone(hands, '\u{1F3FD}'), '🧑🏽‍🤝‍🧑🏽');
	assert.equal(E.withTone(d.list.find((x) => x.e === '😀'), '\u{1F3FD}'), '😀', '피부색 없는 것은 그대로');
});

it('찾기: 한국어 이름·키워드·초성·영어·코드 포인트·이모지 자체', async () => {
	const { list } = await E.loadEmoji();
	const top = (q) => E.search(list, q)[0]?.e;
	assert.equal(top('올린 엄지'), '👍');
	assert.ok(E.search(list, '따봉').some((x) => x.e === '👍'));
	assert.equal(top('thumbs up'), '👍');
	assert.equal(top('U+1F600'), '😀');
	assert.equal(top('1f600'), '😀');
	assert.ok(E.search(list, '대한민국').some((x) => x.e === '🇰🇷'));
	assert.ok(E.search(list, 'ㅇㄹ ㅇㅈ'.replace(/\s/g, '')).some((x) => x.e === '👍'));
	assert.equal(top('🎉'), '🎉');
	assert.equal(E.search(list, '').length, 200);
	assert.deepEqual(E.search(list, 'zzqqxx'), []);
});
