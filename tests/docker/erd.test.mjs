import { it } from 'vitest';
// tests/fixtures/erd: 실제 DB 의 덤프·카탈로그를 다시 만들고(make.sh), 지금 만든 ERD 를 mermaid 로 다시 그려(render.sh) 저장본과 같은지 본다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeGen } from '../fixtures/erd/gen.mjs';

const FX = new URL('../fixtures/erd/', import.meta.url);

it('DB 카탈로그를 다시 읽어도, 지금 ERD 를 다시 그려도 같다', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-erd-'));
	const db = path.join(tmp, 'db');
	const gen = path.join(tmp, 'gen');
	const out = path.join(tmp, 'out');
	fs.mkdirSync(db);
	fs.mkdirSync(out);
	execFileSync('sh', [new URL('make.sh', FX).pathname, db], { stdio: 'ignore' });
	for (const f of ['fk-pg.json', 'fk-mysql.json']) assert.equal(fs.readFileSync(path.join(db, f), 'utf8'), fs.readFileSync(new URL(f, FX), 'utf8'), f);
	writeGen(gen);
	execFileSync('sh', [new URL('render.sh', FX).pathname, gen, out], { stdio: 'ignore' });
	assert.equal(fs.readFileSync(path.join(out, 'render.tsv'), 'utf8'), fs.readFileSync(new URL('render.tsv', FX), 'utf8'));
}, 900000);
