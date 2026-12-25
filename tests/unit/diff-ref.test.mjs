import { it } from 'vitest';
// diff.ts 를 GNU diffutils 3.10·patch 2.8·git 2.47 과 맞춘다 (tests/fixtures/diff/ref, run.sh·Docker 시험 diff 가 만듦):
// 우리 unified 패치를 patch·git apply 로 적용하면 새 글이 되고, 바뀐 줄 수는 diff --minimal 과 같고(LCS 는 하나뿐),
// 무시 옵션은 diff -b·-i 의 같다/다르다 판정과 같고, 실제 git diff(-U99999·여러 파일)를 patchSides 가 제대로 읽는다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { textDiff, patchSides, stripPatchSignature } from '../../src/lib/diff.ts';
import { parsePatch } from 'diff';
import { CASES } from '../fixtures/diff/gen.mjs';

const REF = new URL('../fixtures/diff/ref/', import.meta.url);
const rows = fs.readFileSync(new URL('check.tsv', REF), 'utf8').trim().split('\n').slice(1).map((l) => l.split('\t'));
const CHECK = Object.fromEntries(rows.map(([id, patch, git, del, add, b, w, i]) => [id, { patch, git, del: +del, add: +add, b: b === '1', w: w === '1', i: i === '1' }]));
const opt = (o = {}) => ({ ignoreWhitespace: false, ignoreCase: false, inline: 'word', ...o });

it('우리 패치를 GNU patch·git apply 로 적용하면 새 글과 바이트까지 같다 (바뀐 것 없는 same 은 빈 패치라 뺌)', () => {
	assert.equal(rows.length, CASES.length);
	const bad = rows.filter(([id, p, g]) => id !== 'same' && (p !== 'ok' || g !== 'ok')).map((r) => r.join(' '));
	assert.deepEqual(bad, []);
});

it('지운·더한 줄 수가 GNU diff --minimal 과 같다', () => {
	const diffs = [];
	for (const [id, a, b] of CASES) {
		// GNU diff 는 CRLF 의 \r 도 줄 내용으로 본다: 우리는 \r\n 을 \n 으로 맞추므로 crlf-to-lf 는 줄이 같다고 본다
		if (id === 'crlf-to-lf') continue;
		const r = textDiff(a, b, opt());
		// 마지막 줄의 줄바꿈만 달라도 diff 처럼 바뀐 줄 하나로 센다
		const c = CHECK[id];
		if (r.removed !== c.del || r.added !== c.add) diffs.push(`${id}: -${r.removed} +${r.added} ≠ -${c.del} +${c.add}`);
	}
	assert.deepEqual(diffs, []);
});

it('대소문자 무시는 diff -i 와, 공백 무시는 diff -b 와 같다/다르다 판정이 같다', () => {
	const diffs = [];
	for (const [id, a, b] of CASES) {
		const c = CHECK[id];
		const sameEol = (a === '' || a.endsWith('\n')) === (b === '' || b.endsWith('\n'));
		if (!sameEol || id.startsWith('crlf')) continue;
		const i = textDiff(a, b, opt({ ignoreCase: true })).identical;
		const w = textDiff(a, b, opt({ ignoreWhitespace: true })).identical;
		if (i !== c.i) diffs.push(`${id} -i: ${i} ≠ ${c.i}`);
		if (w !== c.b) diffs.push(`${id} -b: ${w} ≠ ${c.b}`);
	}
	assert.deepEqual(diffs, []);
	// 다른 점 하나: -b 는 들여쓰기가 새로 생긴 줄을 다르다고 보지만 우리는 줄 앞뒤 공백을 지우고 비교한다 (들여쓰기만 바꾼 코드 비교용)
	assert.equal(textDiff('a\nb\n', '  a\nb\n', opt({ ignoreWhitespace: true })).identical, true);
	// -w 처럼 낱말 사이 공백을 아예 없애지는 않는다
	assert.equal(textDiff('a b\n', 'ab\n', opt({ ignoreWhitespace: true })).identical, false);
});

it('git diff -U99999 를 patchSides 로 읽으면 옛·새 글 전체가 나온다', () => {
	const diffs = [];
	for (const [id, a, b] of CASES) {
		const f = new URL(`gitdiff/${id}.diff`, REF);
		const text = fs.readFileSync(f, 'utf8');
		if (!text) continue; // 같은 글
		const r = patchSides(text);
		const strip = (s) => s.replace(/\r?\n$/, '');
		// patchSides 는 \r\n 을 \n 으로 맞춘다
		const want = (s) => strip(s.replace(/\r\n?/g, '\n'));
		if (r.left !== want(a) || r.right !== want(b) || r.files !== 1 || r.hunks !== 1) diffs.push(id);
	}
	assert.deepEqual(diffs, []);
});

it('git format-patch 출력(메일 머리말·diffstat·끝의 "-- " 서명)도 git diff 와 똑같이 읽는다: diff 9 의 parsePatch 는 서명을 hunk 줄로 세다 오류를 냈다', () => {
	const bad = [];
	let n = 0;
	for (const [id, a, b] of CASES) {
		const f = new URL(`formatpatch/${id}.patch`, REF);
		if (!fs.existsSync(f)) continue; // 같은 글이면 커밋할 게 없다
		n++;
		const text = fs.readFileSync(f, 'utf8');
		assert.match(text, /\n-- \n\d+\.\d+/, id);
		const strip = (s) => s.replace(/\r?\n$/, '');
		const want = (s) => strip(s.replace(/\r\n?/g, '\n'));
		try {
			const r = patchSides(text);
			if (r.left !== want(a) || r.right !== want(b) || r.files !== 1 || r.hunks !== 1) bad.push(id);
		} catch (e) {
			bad.push(`${id}: ${e.message}`);
		}
	}
	assert.ok(n >= 40, `${n}`);
	assert.deepEqual(bad, []);
	// 서명만 빼면 diff 9 도 읽는다 = 고친 것이 이 한 가지다
	const one = fs.readFileSync(new URL('formatpatch/near.patch', REF), 'utf8');
	assert.throws(() => parsePatch(one), /more lines than expected/);
	assert.doesNotThrow(() => parsePatch(stripPatchSignature(one)));
});

it('format-patch 두 개를 이어 붙인 것(가운데에도 서명)과, 내용이 "- " 인 줄을 지워 "-- " 가 생긴 패치 (진짜 줄은 남기고 서명만 뺀다)', () => {
	const two = patchSides(fs.readFileSync(new URL('formatpatch/two-commits.patch', REF), 'utf8'));
	// 첫 커밋: 위 multi.diff 와 같은 4파일 (바이너리는 hunk 가 없어 빠짐), 둘째: a.txt 에 한 줄
	assert.equal(two.files, 5);
	assert.match(two.right, /=== a\.txt\nkeep\nnew line\nkeep2\nlast$/);
	const dl = fs.readFileSync(new URL('formatpatch/dash-line.patch', REF), 'utf8');
	assert.match(dl, /\n-- \ndiff --git/); // 첫 파일: 지운 "- " 줄 바로 뒤가 다음 파일
	assert.match(dl, /\n-- \n-- \n\d+\.\d+/); // 둘째 파일: 지운 "- " 줄 뒤가 진짜 서명
	const r = patchSides(dl);
	assert.equal(r.left, '=== a.md\ntitle\n- \n=== b.md\nlist\nitem\n- ');
	assert.equal(r.right, '=== a.md\ntitle\n=== b.md\nlist\nitem');
	// 서명 빼기는 그 두 "-- " 줄을 남긴다
	assert.equal((stripPatchSignature(dl).match(/^-- $/gm) ?? []).length, 2);
});

it('여러 파일·이름 바꿈·새 파일·지운 파일·바이너리가 섞인 git diff (hunk 없는 바이너리는 뺌)', () => {
	const r = patchSides(fs.readFileSync(new URL('gitdiff/multi.diff', REF), 'utf8'));
	assert.equal(r.files, 4);
	assert.equal(r.left, '=== a.txt\nkeep\nold line\nkeep2\n=== added.txt\n=== after.txt\nrename me\nsame\nsame2\nsame3\n=== gone.txt\nto be removed');
	assert.equal(r.right, '=== a.txt\nkeep\nnew line\nkeep2\n=== added.txt\nbrand new\nfile\n=== after.txt\nrename me!\nsame\nsame2\nsame3\n=== gone.txt');
});

it('바뀐 줄이 아주 많은 비교도 금방 끝나고, jsdiff 가 끊긴 뒤 만든 패치(ownPatch)가 jsdiff 와 같은 꼴이다 (예전에는 2만 줄을 뒤집으면 30초 넘게 멈춤)', async () => {
	const { createTwoFilesPatch, applyPatch } = await import('diff');
	const { ownPatch, unifiedPatch } = await import('../../src/lib/diff.ts');
	const N = 20000;
	const base = Array.from({ length: N }, (_, i) => `line ${i} text`);
	for (const b of [[...base].reverse(), base.map((l, i) => (i % 4 ? l : l + ' x')), Array.from({ length: N }, (_, i) => `other ${i}`)]) {
		const a = base.join('\n') + '\n', bt = b.join('\n') + '\n';
		const t = Date.now();
		const r = textDiff(a, bt, opt());
		const p = unifiedPatch(a, bt);
		assert.ok(Date.now() - t < 5000, `${Date.now() - t}ms`);
		assert.equal(applyPatch(a, p), bt);
		assert.equal(r.rows.filter((x) => x.left).length, N);
	}
	// 작은 무작위 사례에서 ownPatch 는 jsdiff 패치와 바이트까지 같다 (줄 끝 줄바꿈 유무·context 0~3 포함)
	let s = 1;
	const rnd = (n) => ((s = (s * 1103515245 + 12345) % 2147483648), s % n);
	for (let k = 0; k < 2000; k++) {
		const mk = () => Array.from({ length: rnd(15) }, () => 'abcde'[rnd(5)]).join('\n') + (rnd(2) ? '\n' : '');
		const a = mk(), b = mk(), c = rnd(4);
		assert.equal(ownPatch(a, b, 'a', 'b', c), createTwoFilesPatch('a', 'b', a, b, undefined, undefined, { context: c }), JSON.stringify([a, b, c]));
	}
}, 60000);

it('아주 긴 한 줄끼리 많이 다르면 줄 안 비교는 줄 전체를 바뀐 것으로 (멈추지 않음)', () => {
	const a = Array.from({ length: 30000 }, (_, i) => `k${i}:${i}`).join(',');
	const b = Array.from({ length: 30000 }, (_, i) => `k${i}:${i * 7}`).join(',');
	const t = Date.now();
	const r = textDiff(a, b, opt({ inline: 'char' }));
	assert.ok(Date.now() - t < 3000);
	assert.deepEqual(r.rows[0].left.parts, [{ value: a, changed: true }]);
});
