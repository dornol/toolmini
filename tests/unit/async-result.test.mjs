import { it } from 'vitest';
// async-result.svelte.ts (입력이 멈춘 뒤 비동기 계산, 지금 입력의 결과만) 를 쓰는 곳 점검. 동작은 화면 시험이 본다
// (tests/fixtures/widgets: /jwt 암호 키 서명, /ssh 키 탭 PKCS#8·OpenSSH·.ppk 풀기·내려받기, /x509 키 짝). 헬퍼 자체의 동작(옛 결과 버림·입력 멈춤·오류)은
// async-result-run.test.mjs 가 Svelte 컴파일러로 직접 돌린다. 여기서는 쓰는 곳이 헬퍼를 쓰는지만 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = (f) => fs.readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8');

it('결과는 $state.raw 에 둔다 ($state 는 프록시로 감싸 === 비교가 늘 틀린다)', () => {
	const s = src('lib/async-result.svelte.ts');
	assert.match(s, /let done = \$state\.raw</);
	assert.doesNotMatch(s, /let done = \$state</);
	// 지금 입력의 결과인지 같은 객체로 가린다
	assert.match(s, /done\?\.input === input/);
});

it('무거운 비동기 계산(키 풀기·키 짝)은 모두 asyncResult 를 쓴다: 손으로 짠 live 플래그·setTimeout 이 남아 있지 않다', () => {
	for (const f of ['routes/jwt/+page.svelte', 'lib/SshKeyPanel.svelte', 'routes/x509/+page.svelte']) {
		const s = src(f);
		assert.match(s, /import \{ asyncResult \} from '#lib\/async-result\.svelte\.js'/, f);
		assert.doesNotMatch(s, /let live = true/, f);
		// 요청은 $derived 로 (같은 입력이면 같은 객체)
		assert.match(s, /const \w+Req = \$derived\(/, f);
	}
	// 다른 곳에서도 결과를 $state 객체에 넣고 === 로 입력과 맞추는 옛 방식이 없다
	const all = fs.readdirSync(new URL('../../src/', import.meta.url), { recursive: true }).filter((f) => /\.svelte$/.test(f));
	const old = all.filter((f) => /let \w+ = \$state<\{ (src|input): /.test(src(f)));
	assert.deepEqual(old, []);
});
