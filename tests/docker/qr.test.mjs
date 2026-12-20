import { it } from 'vitest';
// qr.ts 로 지금 만든 QR(PNG·SVG)을 zbar·ZXing 으로 다시 읽어(tests/fixtures/qr/run.sh) 저장본과 같은지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeGen } from '../fixtures/qr/gen.mjs';

const FX = new URL('../fixtures/qr/', import.meta.url);

it('지금 만든 QR 을 실제 디코더가 저장본과 같게 읽는다', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-qr-'));
	const gen = path.join(tmp, 'gen');
	const out = path.join(tmp, 'out');
	fs.mkdirSync(out);
	writeGen(gen);
	execFileSync('sh', [new URL('run.sh', FX).pathname, gen, out], { stdio: 'ignore' });
	assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'zxing.json'), 'utf8')), JSON.parse(fs.readFileSync(new URL('zxing.json', FX), 'utf8')));
	assert.equal(fs.readFileSync(path.join(out, 'zbar.tsv'), 'utf8'), fs.readFileSync(new URL('zbar.tsv', FX), 'utf8'));
}, 900000);
