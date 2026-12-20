import { it } from 'vitest';
// tests/fixtures/csvexport/make.sh 로 5개 DB 예약어·SQL 내보내기 결과, Python·LibreOffice·cmark-gfm 결과를 다시 만들어 저장본과 같은지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/csvexport/', import.meta.url);
const files = (dir) => fs.readdirSync(new URL(dir + '/', FX)).map((f) => `${dir}/${f}`);

it('예약어·내보내기 기준을 다시 만들어도 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-csvexport-'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out, 'all'], { stdio: 'ignore' });
	for (const f of [...files('reserved'), ...files('db'), ...files('csv'), ...files('md'), 'versions.txt'])
		assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(new URL(f, FX), 'utf8'), f);
	fs.rmSync(out, { recursive: true, force: true });
}, 900000);
