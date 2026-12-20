import { it } from 'vitest';
// tests/fixtures/bytes/make.sh 로 Java 21·Python 기준을 다시 만들어 저장본과 같은지 본다 (bytes.ts 와의 비교는 단위 시험 bytes-ref)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cases } from '../fixtures/bytes/gen.mjs';
import { toPythonBytes } from '../../src/lib/bytes.ts';

const FX = new URL('../fixtures/bytes/', import.meta.url);

it('Java·Python 기준을 다시 만들면 같다', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-bytes-'));
	const w = path.join(tmp, 'w');
	const out = path.join(tmp, 'out');
	fs.mkdirSync(w);
	fs.mkdirSync(out);
	const c = cases();
	fs.writeFileSync(path.join(w, 'cases.json'), JSON.stringify(c) + '\n');
	fs.writeFileSync(path.join(w, 'texts.tsv'), c.texts.map((t) => Buffer.from(t).toString('hex')).join('\n') + '\n');
	fs.writeFileSync(path.join(w, 'ours-python.json'), JSON.stringify(c.byteArrays.map((b) => toPythonBytes(Uint8Array.from(b)))));
	execFileSync('sh', [new URL('make.sh', FX).pathname, w, out], { stdio: 'ignore' });
	for (const f of ['ref-java.tsv', 'ref-python.json']) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(new URL(f, FX), 'utf8'), f);
}, 600000);
