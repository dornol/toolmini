import { it } from 'vitest';
// pq.ts 가 무작위 seed 로 만든 18개 알고리즘 키를 OpenSSL 3.5 에 넣는다 (tests/fixtures/pq/check.sh): PEM 을 읽고 같은 공개키를 내는지,
// 우리 서명을 확인하는지, 우리가 캡슐화한 ML-KEM 암호문을 풀어 같은 공유 비밀을 내는지. 그리고 OpenSSL 이 우리 개인키로 만든 서명을 우리가 확인한다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as P from '../../src/lib/pq.ts';

const FX = new URL('../fixtures/pq/', import.meta.url).pathname;

it('만든 PQC 키·서명·캡슐화를 OpenSSL 이 받아들이고, OpenSSL 서명을 우리가 확인한다', () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-pq-'));
	const k = path.join(tmp, 'k');
	const out = path.join(tmp, 'out');
	fs.mkdirSync(k);
	fs.mkdirSync(out);
	const msg = fs.readFileSync(path.join(FX, 'msg.txt'));
	const keys = {};
	for (const def of P.ALGORITHMS) {
		const key = P.generatePqKey(def.name);
		keys[def.name] = key;
		fs.writeFileSync(path.join(k, `${def.name}.pem`), key.pem.private);
		fs.writeFileSync(path.join(k, `${def.name}.pub.pem`), key.pem.public);
		if (def.family === 'ML-KEM') {
			const { cipherText, sharedSecret } = def.impl.encapsulate(key.publicKey);
			fs.writeFileSync(path.join(k, `${def.name}.ct`), cipherText);
			fs.writeFileSync(path.join(k, `${def.name}.ss`), sharedSecret);
		} else fs.writeFileSync(path.join(k, `${def.name}.sig`), P.signTest(key, msg.toString()).signature);
	}
	execFileSync('docker', ['run', '--rm', '-v', `${k}:/k:ro`, '-v', `${out}:/out`, '-v', `${FX}:/fx:ro`, 'debian:trixie-slim', 'bash', '/fx/check.sh'], { stdio: 'ignore' });
	const rows = fs.readFileSync(path.join(out, 'check.tsv'), 'utf8').trim().split('\n').map((l) => l.split('\t'));
	assert.deepEqual(rows.filter((r) => r[2] !== 'OK').map((r) => r.join(' | ')), []);
	assert.equal(rows.length, 2 * 18 + 3 + 2 * 15, '항목 수 (읽기·공개키 ×18, 풀기 ×3, 확인·서명 ×15)');
	for (const def of P.ALGORITHMS.filter((d) => d.family !== 'ML-KEM')) {
		const sig = new Uint8Array(fs.readFileSync(path.join(out, `${def.name}.osig`)));
		assert.ok(def.impl.verify(sig, new Uint8Array(msg), keys[def.name].publicKey), def.name);
	}
}, 900000);
