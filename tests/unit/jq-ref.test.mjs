import { it } from 'vitest';
// 화면이 보여 주는 jq 명령(cliCommand)을 실제 jq 1.7.1·1.8.2 에서 bash·zsh·dash 로 그대로 실행한 결과(tests/fixtures/jq/ref.json,
// make.sh 로 다시 만듦)와 화면이 쓰는 jq-wasm(1.8.2) 결과를 맞춘다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadJq } from 'jq-wasm';
import { cases } from '../fixtures/jq/gen.mjs';
import * as Q from '../../src/lib/jqrun.ts';

const FX = new URL('../fixtures/jq/', import.meta.url);
const REF = JSON.parse(fs.readFileSync(new URL('ref.json', FX), 'utf8'));
const { inputs, list } = cases();
// 오류 문구는 "jq: error (at data.json:12): …" (CLI, 파일 이름) 과 "jq: error (at <stdin>:12)" 처럼 위치 표기가 달라 위치를 지우고 본다
const normErr = (s) => s.replace(/\(at [^)]*\)/g, '(at …)').replace(/jq: \d+ compile errors?/, 'jq: N compile errors').trim();

it('저장한 명령이 지금 cliCommand 와 같다 (ref.json 이 이 명령으로 만든 것)', () => {
	const stored = fs.readFileSync(new URL('cmds.tsv', FX), 'utf8').trimEnd().split('\n').map((l) => l.split('\t'));
	assert.deepEqual(stored.map(([id, input, cmd]) => [id, input, cmd.replace(/\x01/g, '\n')]), list.map((c) => [c.id, c.input, c.command]));
});

it('셸(bash·zsh·dash)마다 같은 결과: 인용이 셸에 따라 달라지지 않는다', () => {
	for (const v of ['jq-1.7', 'jq-1.8'])
		for (const c of list) assert.deepEqual(REF[v].zsh[c.id], REF[v].bash[c.id], `${v} ${c.id} zsh`), assert.deepEqual(REF[v].dash[c.id], REF[v].bash[c.id], `${v} ${c.id} dash`);
});

it('jq-wasm 결과 = 실제 jq 1.8.2 (출력·종료 코드·오류 문구)', async () => {
	const jq = await loadJq();
	const diffs = [];
	for (const c of list) {
		const r = jq.raw(inputs[c.input], c.filter, Q.flagArgs(c.flags));
		const ref = REF['jq-1.8'].bash[c.id];
		// jq-wasm 은 출력 끝 줄바꿈을 떼고 준다 (화면 표시에는 차이 없음)
		if (r.stdout !== ref.out.replace(/\n+$/, '') || r.exitCode !== ref.code || normErr(r.stderr) !== normErr(ref.err)) diffs.push({ id: c.id, ours: { out: r.stdout, code: r.exitCode, err: r.stderr }, ref });
	}
	assert.deepEqual(diffs, []);
});

it('jq 1.7.1(아직 Debian·Ubuntu 기본)과 1.8.2 가 다른 곳은 오류뿐: ltrimstr 에 문자열 아닌 값, 문법 오류 문구', () => {
	const diff = list.filter((c) => JSON.stringify(REF['jq-1.7'].bash[c.id]) !== JSON.stringify(REF['jq-1.8'].bash[c.id])).map((c) => c.id);
	assert.deepEqual(diff, ['error', 'syntax']);
	assert.match(REF['jq-1.8'].bash.error.err, /startswith\(\) requires string inputs/);
	assert.match(REF['jq-1.7'].bash.error.err, /boom/);
});
