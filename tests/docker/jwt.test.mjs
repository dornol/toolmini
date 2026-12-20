import { it, beforeAll, afterAll } from 'vitest';
// jwt.ts·rsa.ts·x509.ts 를 실제 라이브러리로 확인한다.
//  - JWT: 알고리즘 13개(HS·RS·PS·ES·EdDSA) 14가지(EdDSA 는 Ed25519·Ed448)마다 우리가 만든 토큰을 Python PyJWT·Java jjwt 가 검증하고,
//    그 라이브러리가 만든 토큰을 우리가 검증한다. 키는 Node crypto 로 만든 PEM (PKCS#8·SPKI).
//  - X.509: tests/fixtures/x509/make.sh 를 새 폴더로 다시 돌려(지금 받은 OpenSSL) 서명 방식마다 검증.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import * as J from '../../src/lib/jwt.ts';
import { checkDir } from '../unit/x509-check.mjs';

const P = 'toolmini-jwttest-';
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-jwt-'));
const build = (tag, dockerfile) => execFileSync('docker', ['build', '-q', '-t', tag, '-'], { input: dockerfile, stdio: ['pipe', 'ignore', 'inherit'] });
const t = (name, fn) => it(name, fn, 600000);

const JJWT = '0.12.6';
const JACKSON = '2.17.2';
const MVN = 'https://repo1.maven.org/maven2';
const JARS = [
	`io/jsonwebtoken/jjwt-api/${JJWT}/jjwt-api-${JJWT}.jar`,
	`io/jsonwebtoken/jjwt-impl/${JJWT}/jjwt-impl-${JJWT}.jar`,
	`io/jsonwebtoken/jjwt-jackson/${JJWT}/jjwt-jackson-${JJWT}.jar`,
	`com/fasterxml/jackson/core/jackson-databind/${JACKSON}/jackson-databind-${JACKSON}.jar`,
	`com/fasterxml/jackson/core/jackson-core/${JACKSON}/jackson-core-${JACKSON}.jar`,
	`com/fasterxml/jackson/core/jackson-annotations/${JACKSON}/jackson-annotations-${JACKSON}.jar`
];

/** 경우: id, alg, 키(kp 또는 secret) */
const CASES = [];
beforeAll(() => {
	build(`${P}py`, 'FROM python:3.13-slim\nRUN pip install -q "pyjwt[crypto]==2.10.1"\n');
	build(`${P}java`, `FROM eclipse-temurin:21-jdk\nRUN mkdir /jars && cd /jars && ${JARS.map((j) => `curl -fsSLO ${MVN}/${j}`).join(' && ')}\n`);
	const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
	const ec = { ES256: 'prime256v1', ES384: 'secp384r1', ES512: 'secp521r1' };
	const secret = crypto.randomBytes(64).toString('base64');
	for (const alg of ['HS256', 'HS384', 'HS512']) CASES.push({ id: alg, alg, secret });
	for (const alg of ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512']) CASES.push({ id: alg, alg, kp: rsa, kf: 'RSA' });
	for (const [alg, c] of Object.entries(ec)) CASES.push({ id: alg, alg, kp: crypto.generateKeyPairSync('ec', { namedCurve: c }), kf: 'EC' });
	for (const crv of ['Ed25519', 'Ed448']) CASES.push({ id: `EdDSA-${crv}`, alg: 'EdDSA', kp: crypto.generateKeyPairSync(crv.toLowerCase()), kf: crv });
	const lines = [];
	const cfg = {};
	for (const c of CASES) {
		let key;
		if (c.secret) key = J.secretKey(c.secret, 'base64');
		else {
			fs.writeFileSync(path.join(W, `${c.id}.key`), c.kp.privateKey.export({ type: 'pkcs8', format: 'pem' }));
			fs.writeFileSync(path.join(W, `${c.id}.pub`), c.kp.publicKey.export({ type: 'spki', format: 'pem' }));
			key = J.parseKey(fs.readFileSync(path.join(W, `${c.id}.key`), 'utf8')).key;
		}
		c.ours = J.encode({ alg: c.alg, typ: 'JWT' }, { sub: 'toolmini', iat: 1700000000 }, key);
		cfg[c.id] = { alg: c.alg, secret: c.secret, priv: c.secret ? null : `${c.id}.key`, pub: c.secret ? null : `${c.id}.pub`, token: c.ours };
		lines.push([c.id, c.alg, c.secret ? '' : `${c.id}.key`, c.secret ? '' : `${c.id}.pub`, c.kf ?? '', c.secret ?? '', c.ours].join('|'));
	}
	fs.writeFileSync(path.join(W, 'cfg.json'), JSON.stringify(cfg));
	fs.writeFileSync(path.join(W, 'cfg.txt'), lines.join('\n') + '\n');
	fs.writeFileSync(
		path.join(W, 'py.py'),
		`import json, base64, jwt
from pathlib import Path
w = Path('/w')
out = {'verify': {}, 'tokens': {}, 'version': jwt.__version__}
for id, c in json.loads((w / 'cfg.json').read_text()).items():
    if c.get('secret'):
        sk = pk = base64.b64decode(c['secret'])
    else:
        sk, pk = (w / c['priv']).read_text(), (w / c['pub']).read_text()
    try:
        jwt.decode(c['token'], pk, algorithms=[c['alg']])
        out['verify'][id] = 'ok'
    except Exception as e:
        out['verify'][id] = f'{type(e).__name__}: {e}'
    out['tokens'][id] = jwt.encode({'sub': 'pyjwt', 'n': 1}, sk, algorithm=c['alg'])
print(json.dumps(out))
`
	);
	fs.writeFileSync(
		path.join(W, 'Main.java'),
		`import io.jsonwebtoken.*;
import io.jsonwebtoken.security.*;
import java.nio.file.*;
import java.security.*;
import java.security.spec.*;
import java.util.*;
import javax.crypto.SecretKey;

public class Main {
  static byte[] pem(String f) throws Exception {
    return Base64.getDecoder().decode(Files.readString(Path.of("/w", f)).replaceAll("-----[A-Z ]+-----", "").replaceAll("\\\\s", ""));
  }
  @SuppressWarnings({"unchecked", "rawtypes"})
  public static void main(String[] a) throws Exception {
    for (String line : Files.readAllLines(Path.of("/w/cfg.txt"))) {
      String[] p = line.split("\\\\|", -1);
      String id = p[0], alg = p[1];
      Key sk, vk;
      if (alg.startsWith("HS")) {
        sk = vk = Keys.hmacShaKeyFor(Base64.getDecoder().decode(p[5]));
      } else {
        KeyFactory f = KeyFactory.getInstance(p[4]);
        sk = f.generatePrivate(new PKCS8EncodedKeySpec(pem(p[2])));
        vk = f.generatePublic(new X509EncodedKeySpec(pem(p[3])));
      }
      String v;
      try {
        JwtParserBuilder b = Jwts.parser();
        if (vk instanceof SecretKey s) b.verifyWith(s); else b.verifyWith((PublicKey) vk);
        b.build().parseSignedClaims(p[6]);
        v = "ok";
      } catch (Exception e) {
        v = e.getClass().getSimpleName() + ": " + e.getMessage();
      }
      System.out.println("verify|" + id + "|" + v);
      JwtBuilder jb = Jwts.builder().subject("jjwt");
      jb.signWith(sk, (SecureDigestAlgorithm) Jwts.SIG.get().forKey(alg));
      System.out.println("token|" + id + "|" + jb.compact());
    }
  }
}
`
	);
}, 1200000);
afterAll(() => fs.rmSync(W, { recursive: true, force: true }));

const run = (img, ...cmd) => {
	const r = spawnSync('docker', ['run', '--rm', '-v', `${W}:/w:ro`, img, ...cmd], { encoding: 'utf8', timeout: 300000 });
	assert.equal(r.status, 0, r.stderr);
	return r.stdout;
};
/** 그 라이브러리가 만든 토큰을 우리가 검증 (공개 키·시크릿으로), 한 바이트 바꾼 서명은 거부 */
function checkTheirs(id, token, lib) {
	const c = CASES.find((x) => x.id === id);
	const key = c.secret ? J.secretKey(c.secret, 'base64') : J.parseKey(fs.readFileSync(path.join(W, `${id}.pub`), 'utf8')).key;
	const [h, p, s] = token.split('.');
	assert.equal(JSON.parse(Buffer.from(J.unb64url(h)).toString()).alg, c.alg, `${lib} ${id}`);
	assert.ok(J.verifyToken(token, key), `${lib} 가 만든 ${id} 토큰을 거부`);
	const sig = J.unb64url(s);
	sig[sig.length >> 1] ^= 1;
	assert.equal(J.verifyToken(`${h}.${p}.${J.b64url(sig)}`, key), false, `${lib} ${id}: 바뀐 서명을 받아들임`);
}

t('PyJWT 2.10: 우리 토큰을 검증하고, PyJWT 토큰을 우리가 검증 (14가지: EdDSA 는 Ed25519·Ed448)', () => {
	const out = JSON.parse(run(`${P}py`, 'python', '/w/py.py'));
	assert.equal(Object.keys(out.verify).length, 14);
	for (const [id, v] of Object.entries(out.verify)) assert.equal(v, 'ok', `PyJWT ${out.version} 가 우리 ${id} 토큰을 거부: ${v}`);
	for (const [id, tok] of Object.entries(out.tokens)) checkTheirs(id, tok, 'PyJWT');
});

t(`jjwt ${JJWT} (Java 21): 우리 토큰을 검증하고, jjwt 토큰을 우리가 검증 (14가지: EdDSA 는 Ed25519·Ed448)`, () => {
	const out = run(`${P}java`, 'java', '-cp', '/jars/*', '/w/Main.java');
	const verify = [...out.matchAll(/^verify\|([^|]+)\|(.*)$/gm)];
	const tokens = [...out.matchAll(/^token\|([^|]+)\|(.*)$/gm)];
	assert.equal(verify.length, 14, out);
	for (const [, id, v] of verify) assert.equal(v, 'ok', `jjwt 가 우리 ${id} 토큰을 거부: ${v}`);
	for (const [, id, tok] of tokens) checkTheirs(id, tok, 'jjwt');
});

t('X.509: 지금 받은 OpenSSL 로 만든 인증서 (RSA·PSS·ECDSA·EdDSA·ML-DSA·CSR·체인)', () => {
	const dir = fs.mkdtempSync(path.join(W, 'x509-'));
	execFileSync('sh', [new URL('../fixtures/x509/make.sh', import.meta.url).pathname, dir], { stdio: ['ignore', 'ignore', 'inherit'] });
	assert.ok(checkDir(dir + '/').length >= 18);
});
