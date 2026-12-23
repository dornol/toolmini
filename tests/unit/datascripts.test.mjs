import { it } from 'vitest';
// 자료를 만드는 스크립트 (scripts/oui.mjs·scripts/emoji.mjs — refresh-data.yml 이 매달 돌림): CSV 읽기, 등록부 정리, 조각 나누기, 바뀐 게 없으면 날짜 그대로,
// emoji-test.txt 읽기(완전한 꼴만·피부색 틀·Component 빼기·FE0F), CLDR 이름 붙이기
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCsv, entries, chunks, writeOui } from '../../scripts/oui.mjs';
import { parseEmojiTest, build } from '../../scripts/emoji.mjs';

it('IEEE CSV: 따옴표 안 쉼표·줄바꿈·"", BOM, 등록부 셋을 합쳐 접두사 순·회사 이름 공백 정리, 접두사가 아닌 줄은 뺌', () => {
	assert.deepEqual(parseCsv('a,"b, c","d ""e"""\r\n1,"x\ny",2\n'), [['a', 'b, c', 'd "e"'], ['1', 'x\ny', '2']]);
	assert.deepEqual(parseCsv('a,b'), [['a', 'b']]);
	const head = 'Registry,Assignment,Organization Name,Organization Address\n';
	const e = entries([
		'﻿' + head + 'MA-L,3C22FB,"Apple,  Inc.",1 Infinite Loop\nMA-L,002272,"American Micro-Fuel Device Corp.",x\nMA-L,zz,Bad,x\n',
		head + 'MA-M,C85CE27,"  Some   Corp ",addr\n',
		head + 'MA-S,70B3D5ABC,Tiny,addr\nMA-S,70B3D5ABC,Tiny 2,addr\n'
	]);
	assert.deepEqual(e, [
		['002272', 'American Micro-Fuel Device Corp.'],
		['3C22FB', 'Apple, Inc.'],
		['70B3D5ABC', 'Tiny 2'],
		['C85CE27', 'Some Corp']
	]);
});

it('조각 나누기: 순서·항목을 그대로 나누고, 조각 첫 접두사가 정렬됨, 크기 한도', () => {
	const e = Array.from({ length: 500 }, (_, i) => [i.toString(16).toUpperCase().padStart(6, '0') + (i % 3 ? '' : 'A'), `Co ${i}`]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
	const parts = chunks(e, 400);
	assert.ok(parts.length > 10, `${parts.length}`);
	assert.deepEqual(parts.flatMap(([, l]) => l), e.map(([p, o]) => `${p}\t${o}`));
	for (const [start, lines] of parts) {
		assert.equal(lines[0].split('\t')[0], start);
		assert.ok(lines.join('\n').length < 400 + 30);
	}
	assert.deepEqual(chunks([], 10), []);
	assert.equal(chunks(e).length, 1, '기본 한도면 한 조각');
});

it('writeOui: index·조각 파일, 다시 써도 항목이 그대로면 날짜 그대로, 하나라도 바뀌거나 늘면 오늘 날짜', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-oui-'));
	try {
		const out = pathToFileURL(dir + '/oui/');
		const e = Array.from({ length: 200 }, (_, i) => [i.toString(16).toUpperCase().padStart(6, '0'), `Co ${i}`]);
		assert.equal(writeOui(e, out, '2026-01-01', 500).date, '2026-01-01');
		const files = fs.readdirSync(path.join(dir, 'oui')).sort();
		assert.ok(files.length > 3 && files.at(-1) === 'index.ts', files.join());
		const idx = fs.readFileSync(path.join(dir, 'oui/index.ts'), 'utf8');
		assert.match(idx, /OUI_COUNT = 200;/);
		assert.equal((idx.match(/import\('\.\/c\d\d\.js'\)/g) ?? []).length, files.length - 1);
		// 그대로 → 날짜 그대로
		assert.equal(writeOui(e, out, '2026-02-01', 500).date, '2026-01-01');
		// 회사 이름 하나 바뀜 → 새 날짜
		const e2 = e.map((x, i) => (i === 150 ? [x[0], 'Renamed'] : x));
		assert.equal(writeOui(e2, out, '2026-03-01', 500).date, '2026-03-01');
		assert.equal(writeOui(e2, out, '2026-04-01', 500).date, '2026-03-01');
		// 항목이 늘어남 → 새 날짜, 줄어든 조각 파일은 남지 않는다
		assert.equal(writeOui([...e2, ['FFFFFF', 'New']], out, '2026-05-01', 500).date, '2026-05-01');
		// 마지막 조각만 통째로 빠짐 (남은 조각 내용은 모두 그대로) → 개수로 알아채 새 날짜
		const parts = chunks(e2, 500);
		const dropLast = e2.slice(0, e2.length - parts.at(-1)[1].length);
		assert.equal(writeOui(e2, out, '2026-05-15', 500).date, '2026-05-15');
		assert.equal(writeOui(dropLast, out, '2026-05-20', 500).date, '2026-05-20');
		assert.equal(writeOui(e2.slice(0, 20), out, '2026-06-01', 500).date, '2026-06-01');
		assert.ok(fs.readdirSync(path.join(dir, 'oui')).length < files.length);
		// 만든 조각을 읽으면 원래 항목
		const m = await import(pathToFileURL(path.join(dir, 'oui/c00.ts')).href);
		assert.equal(m.default.split('\n')[0], '000000\tCo 0');
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

const TEST = `# Version: 99.0
# group: Smileys & Emotion
# subgroup: face-smiling
1F600                                                  ; fully-qualified     # 😀 E1.0 grinning face
# subgroup: face-affection
263A FE0F                                              ; fully-qualified     # ☺️ E0.6 smiling face
263A                                                   ; unqualified         # ☺ E0.6 smiling face
# group: People & Body
# subgroup: hand-fingers-open
1F44B                                                  ; fully-qualified     # 👋 E0.6 waving hand
1F44B 1F3FB                                            ; fully-qualified     # 👋🏻 E1.0 waving hand: light skin tone
1F44B 1F3FF                                            ; fully-qualified     # 👋🏿 E1.0 waving hand: dark skin tone
# subgroup: hand-single-finger
261D FE0F                                              ; fully-qualified     # ☝️ E0.6 index pointing up
261D 1F3FB                                             ; fully-qualified     # ☝🏻 E1.0 index pointing up: light skin tone
# subgroup: family
1F9D1 200D 1F91D 200D 1F9D1                            ; fully-qualified     # 🧑‍🤝‍🧑 E12.0 people holding hands
1F9D1 1F3FF 200D 1F91D 200D 1F9D1 1F3FB                ; fully-qualified     # 🧑🏿‍🤝‍🧑🏻 E12.1 people holding hands: dark skin tone, light skin tone
1F9D1 1F3FB 200D 1F91D 200D 1F9D1 1F3FF                ; fully-qualified     # 🧑🏻‍🤝‍🧑🏿 E12.1 people holding hands: light skin tone, dark skin tone
1F9D1 1F3FB 200D 1F91D 200D 1F9D1 1F3FB                ; fully-qualified     # 🧑🏻‍🤝‍🧑🏻 E12.0 people holding hands: light skin tone
# subgroup: person-role
1F575 FE0F 200D 2642 FE0F                              ; fully-qualified     # 🕵️‍♂️ E4.0 man detective
1F575 1F3FB 200D 2642 FE0F                             ; fully-qualified     # 🕵🏻‍♂️ E4.0 man detective: light skin tone
# group: Component
# subgroup: skin-tone
1F3FB                                                  ; component           # 🏻 E1.0 light skin tone
1F9B0                                                  ; fully-qualified     # 🦰 E11.0 red hair
`;

it('emoji-test.txt: fully-qualified 만, Component 빼기, 피부색 변형은 기본에 「1F3FB 를 ~ 로 바꾼 틀」(FE0F 를 뺀 꼴로도 찾음, 섞인 피부색은 틀로 안 씀)', () => {
	const l = parseEmojiTest(TEST);
	assert.deepEqual(l.map((x) => [x.e, x.group, x.sub, x.version, x.name, x.tone]), [
		['😀', 'Smileys & Emotion', 'face-smiling', '1.0', 'grinning face', ''],
		['☺️', 'Smileys & Emotion', 'face-affection', '0.6', 'smiling face', ''],
		['👋', 'People & Body', 'hand-fingers-open', '0.6', 'waving hand', '👋~'],
		['☝️', 'People & Body', 'hand-single-finger', '0.6', 'index pointing up', '☝~'],
		['🧑‍🤝‍🧑', 'People & Body', 'family', '12.0', 'people holding hands', '🧑~‍🤝‍🧑~'],
		// 틀은 피부색 변형에 FE0F 가 남는 꼴: 기본 🕵️‍♂️ 를 FE0F 없이 찾고, ~ 자리에 넣으면 유니코드의 fully-qualified 와 같다
		['🕵️‍♂️', 'People & Body', 'person-role', '4.0', 'man detective', '🕵~\u200d♂️']
	]);
	assert.equal(l.find((x) => x.name === 'man detective').tone.replace('~', '\u{1F3FB}'), '🕵🏻‍♂️');
	// 섞인 피부색(🏿+🏻)이 먼저 나와도 틀로 쓰지 않는다, Component 그룹은 fully-qualified 라도 뺀다
	assert.ok(!l.some((x) => x.e === '🦰'));
});

it('build: CLDR 한국어·영어 이름(FE0F 없는 키도)·키워드(이름과 같은 것은 뺌), 파생(피부색 등) 자료보다 기본 자료가 이김, 그룹·버전', () => {
	const cldr = (key, a) => JSON.stringify({ [key]: { annotations: a } });
	const d = build({
		'emoji-test.txt': TEST,
		'ko.json': cldr('annotations', { '😀': { default: ['웃음', '활짝 웃는 얼굴'], tts: ['활짝 웃는 얼굴'] }, '☺': { default: ['미소'], tts: ['웃는 얼굴'] } }),
		'ko-derived.json': cldr('annotationsDerived', { '😀': { default: ['파생'], tts: ['파생 이름'] }, '🧑‍🤝‍🧑': { default: ['손'], tts: ['손잡은 사람들'] } }),
		'en.json': cldr('annotations', { '😀': { default: ['face', 'grin'], tts: ['grinning face'] } }),
		'en-derived.json': cldr('annotationsDerived', {})
	});
	assert.equal(d.version, '99.0');
	assert.deepEqual(d.groups, ['Smileys & Emotion', 'People & Body']);
	const row = (e) => d.rows.find((r) => r[0] === e);
	assert.deepEqual(row('😀'), ['😀', 0, 0, '활짝 웃는 얼굴', '웃음', 'grinning face', 'face|grin', '1.0', '']);
	assert.deepEqual(row('☺️').slice(3, 5), ['웃는 얼굴', '미소']);
	assert.deepEqual(row('🧑‍🤝‍🧑').slice(3, 6), ['손잡은 사람들', '손', 'people holding hands']);
	assert.equal(row('👋')[3], '', 'CLDR 에 없으면 빈 이름 (스크립트가 개수를 알림)');
	assert.equal(row('👋')[8], '👋~');
});
