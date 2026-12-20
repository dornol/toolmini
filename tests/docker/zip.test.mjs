import { it } from 'vitest';
// zip.ts·epub.ts 로 지금 만든 zip·epub 을 UnZip·7-Zip·Python·Java·epubcheck 로 다시 확인해 저장본과 같은지 본다 (tests/fixtures/zip/run.sh)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeGen } from '../fixtures/zip/gen.mjs';

const REF = new URL('../fixtures/zip/ref/', import.meta.url);

it('지금 만든 zip·epub 을 실제 도구가 저장본과 같게 읽고 epubcheck 를 통과한다', async () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-zip-'));
	const gen = path.join(tmp, 'gen');
	const out = path.join(tmp, 'out');
	fs.mkdirSync(out);
	await writeGen(gen);
	// 남의 도구가 만드는 zip(무작위 바이트)은 다시 만들지 않는다
	fs.cpSync(new URL('foreign', REF), path.join(out, 'foreign'), { recursive: true });
	execFileSync('sh', [new URL('../fixtures/zip/run.sh', import.meta.url).pathname, gen, out], { stdio: 'ignore' });
	// epub·bundle 은 만든 때의 시각을 쓰므로 그 시각만 빼고 비교
	const py = (t) => {
		const d = JSON.parse(t);
		for (const [k, v] of Object.entries(d)) if (/\.epub$|bundle/.test(k)) v.entries.forEach((e) => delete e.date);
		return d;
	};
	const java = (t) => t.split('\n').map((l) => (/^(\S+\.epub|bundle\.zip)\t/.test(l) ? l.split('\t').filter((_, i) => i !== 5).join('\t') : l));
	assert.deepEqual(py(fs.readFileSync(path.join(out, 'python.json'), 'utf8')), py(fs.readFileSync(new URL('python.json', REF), 'utf8')));
	assert.deepEqual(java(fs.readFileSync(path.join(out, 'java.tsv'), 'utf8')), java(fs.readFileSync(new URL('java.tsv', REF), 'utf8')));
	assert.equal(fs.readFileSync(path.join(out, 'unzip.txt'), 'utf8'), fs.readFileSync(new URL('unzip.txt', REF), 'utf8'));
	for (const b of ['novel', 'plain', 'empty', 'long']) {
		const r = JSON.parse(fs.readFileSync(path.join(out, `epubcheck-${b}.epub.json`), 'utf8')).checker;
		assert.deepEqual([r.nFatal, r.nError, r.nWarning], [0, 0, 0], b);
	}
}, 900000);
