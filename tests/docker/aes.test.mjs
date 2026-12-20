import { it } from 'vitest';
// tests/fixtures/aes/make.sh 로 기준 결과를 다시 만들어 저장본과 같은지 보고, 화면이 보여 주는 openssl 명령(opensslCommand)을
// OpenSSL 1.1.1·3.x 에서 그대로 실행한다: 우리가 만든 암호문(salt 무작위)을 그 명령으로 풀고, 그 명령으로 만든 암호문을 우리가 푼다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as A from '../../src/lib/aes.ts';

const FX = new URL('../fixtures/aes/', import.meta.url);
const C = JSON.parse(fs.readFileSync(new URL('cases.json', FX), 'utf8'));
const pt = (x) => new Uint8Array(x.ptHex !== undefined ? Buffer.from(x.ptHex, 'hex') : Buffer.from(x.pt, 'utf8'));
const params = (o) => ({ mode: o.mode, keyBits: o.bits, kdf: o.kdf, iter: o.iter });
const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;

it('기준 결과를 다시 만들면 같고, 화면의 openssl 명령이 실제로 돈다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-aes-'));
	const lines = [];
	for (const o of C.openssl) {
		const ours = Buffer.from(A.opensslEncrypt(params(o), o.password, pt(o)).data).toString('base64');
		lines.push(`printf '%s' ${q(ours)} | ${A.opensslCommand(params(o), true, o.password)} > dec-${o.id}.bin 2> dec-${o.id}.err || true`);
		lines.push(`${A.opensslCommand(params(o), false, o.password)} < /w/pt/${o.id}.bin > enc-${o.id}.txt 2> enc-${o.id}.err || true`);
	}
	fs.writeFileSync(path.join(out, 'cmds.sh'), lines.join('\n') + '\n');
	execFileSync('sh', [new URL('make.sh', FX).pathname, out, path.join(out, 'cmds.sh')], { stdio: 'ignore' });
	for (const f of ['ref-java.json', 'ref-python.json', 'ref-openssl-1.1.json', 'ref-openssl-3.json'])
		assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, f), 'utf8')), JSON.parse(fs.readFileSync(new URL(f, FX), 'utf8')), f);
	const problems = [];
	for (const v of ['ref-openssl-1.1', 'ref-openssl-3'])
		for (const o of C.openssl) {
			const dir = path.join(out, v + '-cmd');
			const dec = fs.readFileSync(path.join(dir, `dec-${o.id}.bin`));
			if (!dec.equals(Buffer.from(pt(o)))) problems.push(`${v} ${o.id}: 우리 암호문을 못 풂 — ${fs.readFileSync(path.join(dir, `dec-${o.id}.err`), 'utf8').trim()}`);
			const enc = fs.readFileSync(path.join(dir, `enc-${o.id}.txt`), 'utf8').trim();
			try {
				const back = A.opensslDecrypt(params(o), o.password, new Uint8Array(Buffer.from(enc, 'base64'))).plaintext;
				if (!Buffer.from(back).equals(Buffer.from(pt(o)))) problems.push(`${v} ${o.id}: 그 명령의 암호문을 풀었더니 다름`);
			} catch (e) {
				problems.push(`${v} ${o.id}: 그 명령의 암호문을 못 풂 — ${e.message} ${fs.readFileSync(path.join(dir, `enc-${o.id}.err`), 'utf8').trim()}`);
			}
		}
	assert.deepEqual(problems, []);
}, 900000);
