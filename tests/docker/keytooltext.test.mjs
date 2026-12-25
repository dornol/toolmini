import { it } from 'vitest';
// keytool 출력 읽기(keytooltext.ts)를 지금 만든 출력으로: 고정 자료에 없는 것
//  - 서버 시간대가 KST (keytool 은 JVM 기본 시간대로 날짜를 찍는다: 「… KST 2026」)
//  - CA 가 서명한 체인 (인증서 체인 길이: 2, BasicConstraints CA:true), 쉼표·공백이 든 별칭
// 같은 키스토어 파일을 keystore.ts 로 연 값과 맞춘다
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseKeytoolText, keytoolNotices } from '../../src/lib/keytooltext.ts';
import * as K from '../../src/lib/keystore.ts';
import * as X from '../../src/lib/x509.ts';

it('JDK 21 · TZ=Asia/Seoul: CA 가 서명한 체인·KST 날짜·쉼표 든 별칭을 영어·한국어 출력에서 키스토어 파일과 같게 읽는다', () => {
	const w = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-keytool-'));
	try {
		execFileSync(
			'docker',
			[
				'run', '--rm', '-e', 'TZ=Asia/Seoul', '-v', `${w}:/w`, '-w', '/w', 'eclipse-temurin:21-jre', 'sh', '-ec',
				`P=live-pass-1
keytool -genkeypair -keystore ca.p12 -storepass $P -alias ca -keyalg EC -groupname secp384r1 -dname "CN=Live CA, O=Fixture" -ext bc:c -validity 3650 2>/dev/null
keytool -genkeypair -keystore ks.p12 -storepass $P -alias "web, prod 1" -keyalg RSA -keysize 2048 -dname "CN=live.test.example, OU=Dev, O=Fixture" -validity 400 2>/dev/null
keytool -certreq -keystore ks.p12 -storepass $P -alias "web, prod 1" -file web.csr 2>/dev/null
keytool -gencert -keystore ca.p12 -storepass $P -alias ca -infile web.csr -outfile web.crt -rfc -validity 90 -ext san=dns:live.test.example,dns:www.live.test.example,ip:192.0.2.9 2>/dev/null
keytool -exportcert -keystore ca.p12 -storepass $P -alias ca -rfc -file ca.crt 2>/dev/null
keytool -importcert -noprompt -keystore ks.p12 -storepass $P -alias live-ca -file ca.crt 2>/dev/null
keytool -importcert -noprompt -keystore ks.p12 -storepass $P -alias "web, prod 1" -file web.crt 2>/dev/null
for L in en ko; do
  keytool -J-Duser.language=$L -list -v -keystore ks.p12 -storepass $P > list-$L.v.txt 2>&1 || true
  keytool -J-Duser.language=$L -list -keystore ks.p12 -storepass $P > list-$L.txt 2>&1
done
chown -R ${process.getuid()}:${process.getgid()} /w`
			],
			{ stdio: ['ignore', 'pipe', 'pipe'] }
		);
		const store = K.load(new Uint8Array(fs.readFileSync(path.join(w, 'ks.p12'))), 'live-pass-1');
		const byAlias = Object.fromEntries(store.entries.map((e) => [e.alias, (e.kind === 'key' ? e.chain : [e.cert]).map((d) => X.parseCertificate(d))]));
		assert.deepEqual(Object.keys(byAlias).sort(), ['live-ca', 'web, prod 1']);
		for (const L of ['en', 'ko']) {
			const v = fs.readFileSync(path.join(w, `list-${L}.v.txt`), 'utf8');
			assert.match(v, / KST \d{4}/, L);
			const d = parseKeytoolText(v);
			assert.deepEqual(keytoolNotices(d), [], L);
			for (const e of d.entries) {
				const want = byAlias[e.alias];
				assert.ok(want, `${L} ${e.alias}`);
				assert.equal(e.chain.length, want.length, `${L} ${e.alias}`);
				e.chain.forEach((c, i) => {
					assert.equal(c.owner, X.nameToString(want[i].subject, true));
					assert.equal(c.sha256, want[i].fingerprints.sha256);
					assert.equal(c.notBefore.toISOString(), want[i].notBefore.toISOString(), `${L} ${e.alias} #${i}`);
					assert.equal(c.notAfter.toISOString(), want[i].notAfter.toISOString(), `${L} ${e.alias} #${i}`);
					assert.deepEqual(c.sans.map((s) => `${s.type}:${s.value}`), X.sanNames(want[i]).map((s) => `${s.type}:${s.value}`));
				});
			}
			const web = d.entries.find((e) => e.alias === 'web, prod 1');
			assert.deepEqual([web.type, web.chain.length, web.chain[1].ca], ['PrivateKeyEntry', 2, true], L);
			// -list (자세히 아님): 쉼표 든 별칭과 지문
			const l = parseKeytoolText(fs.readFileSync(path.join(w, `list-${L}.txt`), 'utf8'));
			assert.deepEqual(l.entries.map((e) => [e.alias, e.fingerprint]).sort(), Object.entries(byAlias).map(([a, c]) => [a, c[0].fingerprints.sha256]).sort(), L);
		}
	} finally {
		fs.rmSync(w, { recursive: true, force: true });
	}
});
