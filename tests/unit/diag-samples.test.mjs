import { it } from 'vitest';
// 진단 탭의 「예시」(diag-samples.ts): 정답 자료 파일을 그대로 읽는다. 예시마다 홈 감지가 그 탭으로 보내고, 그 탭이 알림을 하나 이상 낸다
// (예시를 눌러도 아무 말이 없으면 예시가 아니다)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { detect } from '../../src/lib/detect.ts';
import { TABS, SAMPLE_FILES as samples, readSample as read, sampleButtonFiles } from './diag-tabs.mjs';

it('예시마다 파일이 있고, 홈 감지가 그 탭으로 보낸다 (예시 열쇠 = 진단 탭 표의 열쇠)', () => {
	assert.deepEqual(Object.keys(samples).sort(), Object.keys(TABS).sort());
	for (const [key, file] of Object.entries(samples)) {
		assert.ok(fs.existsSync(new URL(`../../${file}`, import.meta.url)), file);
		const top = detect(read(key))[0];
		assert.deepEqual([top.slug, top.target], [TABS[key].slug ?? 'server-tools', key], `${key}: ${file}`);
	}
});

it('예시마다 그 탭이 알림을 하나 이상 낸다', () => {
	for (const key of Object.keys(samples)) assert.ok(TABS[key].hints(read(key))?.length >= 1, key);
});

it('예시 단추는 진단 탭마다 있고, sample 이름은 diag-samples.ts 의 열쇠', () => {
	const files = sampleButtonFiles();
	assert.equal(files.length, Object.keys(TABS).length, files.join());
	const used = files.map((f) => /<SampleButtons bind:text sample="(\w+)"[^\n]*? for="([\w-]+)"/.exec(fs.readFileSync(new URL(`../../src/routes/${f}.svelte`, import.meta.url), 'utf8')));
	assert.ok(used.every(Boolean), files.filter((_, i) => !used[i]).join());
	assert.deepEqual(used.map((m) => m[1]).sort(), Object.keys(samples).sort());
	// for 는 그 파일의 textarea id
	for (let i = 0; i < files.length; i++) assert.match(fs.readFileSync(new URL(`../../src/routes/${files[i]}.svelte`, import.meta.url), 'utf8'), new RegExp(`<textarea[\\s\\S]{0,40}id="${used[i][2]}"`), files[i]);
});
