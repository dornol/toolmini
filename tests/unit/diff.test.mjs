import { it } from 'vitest';
// diff: unified diff → 옛·새 글 (src/lib/diff.ts patchSides)
import assert from 'node:assert/strict';
import { patchSides, unifiedPatch } from '../../src/lib/diff.ts';

it('hunk 하나면 옛·새 글을 그대로 되살린다', () => {
	const a = 'server:\n  port: 8080\n  host: a\n';
	const b = 'server:\n  port: 9090\n  host: a\n';
	const r = patchSides(unifiedPatch(a, b));
	assert.deepEqual(r, { left: 'server:\n  port: 8080\n  host: a', right: 'server:\n  port: 9090\n  host: a', files: 1, hunks: 1 });
});

it('hunk 여럿·파일 여럿은 양쪽에 같은 표시 줄을 넣는다', () => {
	const patch = [
		'diff --git a/a.txt b/a.txt',
		'--- a/a.txt',
		'+++ b/a.txt',
		'@@ -1,2 +1,2 @@',
		'-x',
		'+y',
		' same',
		'@@ -10,1 +10,2 @@',
		' ten',
		'+eleven',
		'\\ No newline at end of file',
		'diff --git a/b.txt b/b.txt',
		'new file mode 100644',
		'--- /dev/null',
		'+++ b/b.txt',
		'@@ -0,0 +1 @@',
		'+hello',
		''
	].join('\r\n');
	const r = patchSides(patch);
	assert.equal(r.files, 2);
	assert.equal(r.hunks, 3);
	assert.equal(r.left, ['=== a.txt', '@@ -1,2 +1,2 @@', 'x', 'same', '@@ -10,1 +10,2 @@', 'ten', '=== b.txt'].join('\n'));
	assert.equal(r.right, ['=== a.txt', '@@ -1,2 +1,2 @@', 'y', 'same', '@@ -10,1 +10,2 @@', 'ten', 'eleven', '=== b.txt', 'hello'].join('\n'));
});

it('패치가 아니면 던진다', () => {
	assert.throws(() => patchSides('그냥 글'), /hunk/);
});
