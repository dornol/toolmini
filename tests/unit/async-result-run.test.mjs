import { it, beforeAll } from 'vitest';
// async-result.svelte.ts 를 실제로 돌린다: Svelte 컴파일러로 rune 을 컴파일해 Node 에서 $effect 를 굴린다
// (화면 시험은 /jwt·/ssh·/x509 에서 결과가 보이는지만 본다. 여기서는 늦게 끝난 옛 계산·입력 멈춤·오류·같은 입력 판정을 직접)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { pathToFileURL } from 'node:url';
import { compileModule } from 'svelte/compiler';
import * as $ from 'svelte/internal/client';
import { flushSync } from 'svelte';

let asyncResult;
beforeAll(async () => {
	const src = fs.readFileSync(new URL('../../src/lib/async-result.svelte.ts', import.meta.url), 'utf8');
	let js = compileModule(stripTypeScriptTypes(src), { generate: 'client', filename: 'async-result.svelte.js' }).js.code;
	// 컴파일된 코드가 이 시험과 같은 Svelte 런타임을 쓰게 (따로 불러오면 반응성이 이어지지 않는다)
	js = js.replace(/from ['"]svelte\/internal\/client['"]/g, `from '${import.meta.resolve('svelte/internal/client')}'`);
	assert.doesNotMatch(js, /from ['"]svelte['"/]/, '바꾸지 못한 svelte import');
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-ar-'));
	const file = path.join(dir, 'async-result.mjs');
	fs.writeFileSync(file, js);
	({ asyncResult } = await import(pathToFileURL(file).href));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** 반응형 입력 하나와 asyncResult 를 effect_root 안에 만든다 */
function setup(run, delay = () => 0) {
	const input = $.state(null);
	let r;
	const stop = $.effect_root(() => {
		r = asyncResult(() => $.get(input), run, delay);
	});
	flushSync();
	return {
		set(v) {
			$.set(input, v);
			flushSync();
		},
		get current() {
			return r.current;
		},
		stop
	};
}
/** 조건이 맞을 때까지 (최대 2초) */
async function until(f) {
	for (let i = 0; i < 200 && !f(); i++) await sleep(10);
	return f();
}

it('입력이 null 이면 계산하지 않는다. 입력을 주면 결과가, 오류면 오류 문구가', async () => {
	const calls = [];
	const t = setup(async (x) => {
		calls.push(x.n);
		if (x.n < 0) throw new Error(`음수: ${x.n}`);
		return x.n * 2;
	});
	await sleep(30);
	assert.deepEqual([t.current, calls], [null, []]);
	t.set({ n: 21 });
	assert.ok(await until(() => t.current));
	assert.deepEqual(t.current, { value: 42 });
	t.set({ n: -1 });
	// 새 입력의 결과가 나오기 전엔 옛 결과를 보이지 않는다
	assert.equal(t.current, null);
	assert.ok(await until(() => t.current));
	assert.deepEqual(t.current, { error: '음수: -1' });
	t.set(null);
	assert.equal(t.current, null);
	assert.deepEqual(calls, [21, -1]);
	t.stop();
});

it('늦게 끝난 옛 계산이 새 결과를 덮지 않는다 (느린 A 를 시작한 뒤 빠른 B 로 바꿈)', async () => {
	const done = [];
	const t = setup(async (x) => {
		await sleep(x.ms);
		done.push(x.id);
		return x.id;
	});
	t.set({ id: 'A', ms: 150 });
	await sleep(20); // A 는 시작했지만 아직
	t.set({ id: 'B', ms: 10 });
	assert.ok(await until(() => t.current));
	assert.deepEqual(t.current, { value: 'B' });
	await sleep(200); // A 도 끝남
	assert.deepEqual(done, ['B', 'A']);
	assert.deepEqual(t.current, { value: 'B' }, 'A 가 늦게 끝나도 B 그대로');
	t.stop();
});

it('입력이 멈춘 뒤에만 계산한다 (delay 안의 연속 입력은 마지막 것 하나만), 같은 내용이라도 새 객체면 다시 계산', async () => {
	const calls = [];
	const t = setup(
		async (x) => (calls.push(x.v), x.v),
		() => 60
	);
	for (const v of ['a', 'ab', 'abc']) {
		t.set({ v });
		await sleep(15);
	}
	assert.ok(await until(() => t.current));
	assert.deepEqual([t.current, calls], [{ value: 'abc' }, ['abc']]);
	// 같은 글자라도 새 객체 = 새 입력 ($derived 가 입력이 바뀌면 새 객체를 만든다)
	t.set({ v: 'abc' });
	assert.equal(t.current, null);
	assert.ok(await until(() => t.current));
	assert.deepEqual(calls, ['abc', 'abc']);
	t.stop();
});

it('멈춘(stop) 뒤에 끝난 계산은 결과를 남기지 않고, 그 뒤 타이머도 돌지 않는다', async () => {
	const calls = [];
	const t = setup(
		async (x) => (calls.push(x), x),
		() => 40
	);
	t.set({ v: 1 });
	t.stop();
	await sleep(80);
	assert.deepEqual(calls, []);
});
