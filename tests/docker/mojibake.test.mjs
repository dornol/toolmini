import { it } from 'vitest';
// tests/fixtures/mojibake/make.sh 로 Python·Java 기준을 다시 만들어 저장본과 같은지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LINES } from '../fixtures/mojibake/gen.mjs';

const FX = new URL('../fixtures/mojibake/', import.meta.url);

it('깨진 글 기준을 다시 만들어도 같다', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-moji-'));
	const out = path.join(tmp, 'out');
	fs.mkdirSync(out);
	fs.writeFileSync(path.join(tmp, 'lines.json'), JSON.stringify(LINES));
	execFileSync('sh', [new URL('make.sh', FX).pathname, tmp, out], { stdio: 'ignore' });
	for (const f of ['ref-python.json', 'ref-java.json', 'versions.txt']) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(new URL(f, FX), 'utf8'), f);
	fs.rmSync(tmp, { recursive: true, force: true });
}, 600000);
