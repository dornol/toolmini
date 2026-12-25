import { it } from 'vitest';
// 암호 걸린 키를 앱이 푼 결과를 실제 OpenSSH·OpenSSL 이 다시 읽는다 (고정 자료의 공개키 비교로는 개인 부분이 맞는지 알 수 없으므로):
//  - OpenSSH 키 (ssh-decrypt.ts): 지금 ssh-keygen 으로 암호 8가지 × 키 3종을 새로 걸고, 앱이 풀어 낸 암호 없는 키를
//    ssh-keygen -y 가 비밀번호 없이 읽어 같은 공개키를 내고, 그 키로 ssh-keygen -Y sign 한 서명이 공개키로 검증되는지
//  - PKCS#8 (pkcs8-decrypt.ts): openssl 이 지금 scrypt·PBKDF2 로 건 키를 앱이 풀고, openssl pkey 가 그 평문 키를 읽어 같은 공개키
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as D from '../../src/lib/ssh-decrypt.ts';
import { decryptPrivatePem } from '../../src/lib/pkcs8-decrypt.ts';

const CIPHERS = ['aes256-ctr', 'aes128-ctr', 'aes192-ctr', 'aes128-cbc', 'aes256-cbc', 'aes128-gcm@openssh.com', 'aes256-gcm@openssh.com', 'chacha20-poly1305@openssh.com'];
const run = (dir, script) => execFileSync('docker', ['run', '--rm', '-v', `${dir}:/w`, '-w', '/w', 'alpine:3.22', 'sh', '-ec', `apk add -q openssh-keygen openssl >/dev/null; ${script.replace(/;\s*$/, "")}; chown -R ${process.getuid()}:${process.getgid()} /w`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

it('OpenSSH 키 24개: 앱이 푼 키를 ssh-keygen 이 비밀번호 없이 읽고 서명까지 된다', () => {
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-sshenc-'));
	try {
		const names = [];
		let gen = '';
		for (const c of CIPHERS)
			for (const t of ['ed25519', 'rsa', 'ecdsa']) {
				const n = `${t}-${c.split('@')[0]}`;
				names.push(n);
				gen += `ssh-keygen -q -t ${t} ${t === 'rsa' ? '-b 2048' : ''} -N live-pass -Z ${c} -a 8 -C live-${n} -f ${n}; ssh-keygen -y -P live-pass -f ${n} > ${n}.want; `;
			}
		run(w, gen);
		let check = 'echo signed > msg; ';
		for (const n of names) {
			const d = D.decryptOpenSsh(fs.readFileSync(path.join(w, n), 'utf8'), 'live-pass');
			assert.equal(d.rounds, 8);
			fs.writeFileSync(path.join(w, `${n}.plain`), d.pem, { mode: 0o600 });
			check += `ssh-keygen -y -P '' -f ${n}.plain > ${n}.got; ssh-keygen -Y sign -q -f ${n}.plain -n file msg && mv msg.sig ${n}.sig; echo "x $(cut -d' ' -f1,2 ${n}.got)" > ${n}.allowed; ssh-keygen -Y verify -f ${n}.allowed -I x -n file -s ${n}.sig < msg > /dev/null && echo ${n} ok; `;
		}
		const out = run(w, check);
		for (const n of names) {
			assert.match(out, new RegExp(`^${n} ok$`, 'm'), n);
			const cut = (f) => fs.readFileSync(path.join(w, f), 'utf8').trim().split(' ').slice(0, 2).join(' ');
			assert.equal(cut(`${n}.got`), cut(`${n}.want`), n);
		}
		assert.equal(names.length, 24);
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
}, 900000);

it('PKCS#8: openssl 이 지금 건 키(scrypt·PBKDF2·PBE)를 앱이 풀면 openssl pkey 가 읽고 같은 공개키', async () => {
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-p8enc-'));
	try {
		const modes = { scrypt: '-scrypt', default: '', des3: '-v2 des3', pbe: '-v1 PBE-SHA1-3DES' };
		let gen = '';
		for (const k of ['RSA', 'ED25519', 'EC'])
			for (const [m, opt] of Object.entries(modes)) gen += `openssl genpkey -algorithm ${k} ${k === 'EC' ? '-pkeyopt ec_paramgen_curve:P-384' : ''} -out ${k}-${m}.plain; openssl pkcs8 -topk8 -in ${k}-${m}.plain -passout pass:live-pass ${opt} -out ${k}-${m}.enc; openssl pkey -in ${k}-${m}.plain -pubout -out ${k}-${m}.want; `;
		run(w, gen);
		let check = '';
		const names = [];
		for (const k of ['RSA', 'ED25519', 'EC'])
			for (const m of Object.keys(modes)) {
				const n = `${k}-${m}`;
				names.push(n);
				fs.writeFileSync(path.join(w, `${n}.app`), await decryptPrivatePem(fs.readFileSync(path.join(w, `${n}.enc`), 'utf8'), 'live-pass'));
				check += `openssl pkey -in ${n}.app -pubout -out ${n}.got; `;
			}
		run(w, check);
		for (const n of names) assert.equal(fs.readFileSync(path.join(w, `${n}.got`), 'utf8'), fs.readFileSync(path.join(w, `${n}.want`), 'utf8'), n);
		assert.equal(names.length, 12);
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
}, 900000);

it('PuTTY .ppk → OpenSSH: 지금 puttygen 이 만든 키(v2·v3, 암호 있음·없음)를 앱이 바꾼 것이 puttygen -O private-openssh-new 와 확인용 숫자 말고 바이트까지 같고, ssh-keygen 이 읽고 서명한다', async () => {
	const P = await import('../../src/lib/ppk-decrypt.ts');
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-ppk-'));
	try {
		const kinds = { ed25519: '-t ed25519', rsa: '-t rsa -b 2048', ecdsa256: '-t ecdsa -b 256', ecdsa384: '-t ecdsa -b 384', ecdsa521: '-t ecdsa -b 521' };
		const params = { v2: 'version=2', v3: 'version=3,kdf=argon2id,memory=1024,passes=2,parallelism=1' };
		const names = [];
		let gen = 'echo live-pass > pw; ';
		for (const [k, opt] of Object.entries(kinds))
			for (const [v, pp] of Object.entries(params))
				for (const enc of ['enc', 'plain']) {
					const n = `${k}-${v}-${enc}`;
					names.push(n);
					const pass = enc === 'enc' ? 'pw' : '/dev/null';
					gen += `puttygen ${opt} -C live-${n} -o ${n}.ppk --ppk-param ${pp} --new-passphrase ${pass}; puttygen ${n}.ppk -O private-openssh-new -o ${n}.theirs --old-passphrase ${pass} --new-passphrase /dev/null; `;
				}
		const deb = (script) => execFileSync('docker', ['run', '--rm', '-v', `${w}:/w`, '-w', '/w', 'debian:trixie-slim', 'sh', '-ec', `apt-get update -qq >/dev/null && apt-get install -y -qq putty-tools openssh-client >/dev/null 2>&1; ${script.replace(/;\s*$/, '')}; chown -R ${process.getuid()}:${process.getgid()} /w`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
		deb(gen);
		const section = (pem) => {
			const b = Buffer.from(pem.replace(/-----[^-]+-----/g, '').replace(/\s/g, ''), 'base64');
			// magic 15 + string none + string none + string '' + u32 1 + string pub + string section
			let o = 15;
			const str = () => {
				const n = b.readUInt32BE(o);
				const v = b.subarray(o + 4, o + 4 + n);
				o += 4 + n;
				return v;
			};
			const head = [str(), str(), str()].map((x) => x.toString()).join('|');
			o += 4;
			const pub = str();
			return { head, pub, priv: str() };
		};
		let check = 'echo signed > msg; ';
		for (const n of names) {
			const text = fs.readFileSync(path.join(w, `${n}.ppk`), 'utf8');
			const c = P.checkPpk(text, n.endsWith('-enc') ? 'live-pass' : '');
			assert.equal(c.macOk, true, n);
			const mine = P.ppkToOpenSsh(text, c.priv);
			const theirs = fs.readFileSync(path.join(w, `${n}.theirs`), 'utf8');
			const [a, b] = [section(mine), section(theirs)];
			assert.equal(a.head, 'none|none|', n);
			assert.equal(b.head, 'none|none|', n);
			assert.deepEqual(a.pub, b.pub, n);
			// 확인용 숫자(앞 8바이트)는 무작위라 빼고 비교
			assert.deepEqual(a.priv.subarray(8), b.priv.subarray(8), n);
			fs.writeFileSync(path.join(w, `${n}.mine`), mine, { mode: 0o600 });
			check += `ssh-keygen -y -P '' -f ${n}.mine > ${n}.got; ssh-keygen -y -P '' -f ${n}.theirs > ${n}.want; ssh-keygen -Y sign -q -f ${n}.mine -n file msg && mv msg.sig ${n}.sig; echo "x $(cut -d' ' -f1,2 ${n}.got)" > ${n}.allowed; ssh-keygen -Y verify -f ${n}.allowed -I x -n file -s ${n}.sig < msg > /dev/null && echo ${n} ok; `;
		}
		const out = deb(check);
		const cut = (f) => fs.readFileSync(path.join(w, f), 'utf8').trim().split(' ').slice(0, 2).join(' ');
		for (const n of names) {
			assert.match(out, new RegExp(`^${n} ok$`, 'm'), n);
			assert.equal(cut(`${n}.got`), cut(`${n}.want`), n);
		}
		assert.equal(names.length, 20);
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
}, 900000);

it('/jwt 서명용 OpenSSH → JWK (openssh-jwk.ts): 지금 ssh-keygen 이 만든 키 5종(암호 있음·없음)을 ssh-keygen -p -m PEM 으로 바꾼 PEM 의 JWK 와 같다 (ed25519 는 seed 에서 만든 공개 키가 .pub 와 같다)', async () => {
	const O = await import('../../src/lib/openssh-jwk.ts');
	const crypto = await import('node:crypto');
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-sshjwk-'));
	try {
		const keys = [['ed25519', ''], ['rsa', '-b 3072'], ['ecdsa', '-b 256'], ['ecdsa', '-b 384'], ['ecdsa', '-b 521']];
		let gen = '';
		const names = [];
		for (const [t, b] of keys)
			for (const pw of ['', 'live-pass']) {
				const n = `${t}${b.replace(/\D/g, '')}-${pw ? 'enc' : 'plain'}`;
				names.push([n, pw]);
				// .pem: 같은 키를 비밀번호 없이 PEM(PKCS#1·SEC1, ed25519 는 PKCS#8) 으로 바꾼 복사본
				gen += `ssh-keygen -q -t ${t} ${b} -N '${pw}' -C c-${n} -f ${n}; cp ${n} ${n}.pem; ssh-keygen -q -p -P '${pw}' -N '' -m PEM -f ${n}.pem; `;
			}
		run(w, gen);
		for (const [n, pw] of names) {
			const r = O.openSshPrivateJwk(fs.readFileSync(path.join(w, n), 'utf8'), pw);
			assert.equal(r.comment, `c-${n}`);
			// 서명 탭에 넘길 때 고르는 알고리즘 (머리말만 읽음)이 키에서 나온 것과 같다: P-384·P-521 도
			const J = await import('../../src/lib/jwt.ts');
			assert.equal(J.signAlgFor(fs.readFileSync(path.join(w, n), 'utf8')), r.alg, n);
			if (n.startsWith('ed25519')) {
				// ssh-keygen 은 ed25519 를 PEM 으로 바꾸지 않는다: 우리 seed(d) 로 Node 가 만든 공개 키가 ssh-keygen 의 .pub 와 같은지
				const pub = crypto.createPublicKey(crypto.createPrivateKey({ key: r.jwk, format: 'jwk' })).export({ format: 'jwk' });
				const blob = Buffer.from(fs.readFileSync(path.join(w, `${n}.pub`), 'utf8').split(' ')[1], 'base64');
				assert.equal(pub.x, blob.subarray(-32).toString('base64url'), n);
				assert.equal(r.jwk.x, pub.x, n);
				continue;
			}
			const want = crypto.createPrivateKey(fs.readFileSync(path.join(w, `${n}.pem`), 'utf8')).export({ format: 'jwk' });
			assert.deepEqual(Object.fromEntries(Object.entries(r.jwk).sort()), Object.fromEntries(Object.entries(want).sort()), n);
		}
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
}, 600000);
