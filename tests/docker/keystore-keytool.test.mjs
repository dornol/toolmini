// keystore.ts 로 저장한 파일을 실제 keytool(Java 8·17·21·25)이 여는지, 키까지 꺼내지는지 (eclipse-temurin 이미지)
import { it, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as K from '../../src/lib/keystore.ts';
const F = new URL('../fixtures/keystore/', import.meta.url).pathname;
let OUT;
const read = (f, pw = 'changeit') => K.load(new Uint8Array(fs.readFileSync(F + f)), pw);
beforeAll(async () => {
	OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-ks-'));
	const put = (name, entries, format, pw = 'newpass1') => fs.writeFileSync(path.join(OUT, name), K.save(entries, { format, password: pw }));
	const jks = read('j21-jks.ks'), p12 = read('j21-pkcs12.ks'), jc = read('j21-jceks-secret.ks');
	K.tryUnseal(jc.entries.find((e) => e.alias === 'hmac-key'), 'hmacpass');
	for (const f of ['pkcs12', 'pkcs12-legacy', 'jks']) put(`from-jks.${f}`, jks.entries, f);
	for (const f of ['pkcs12', 'pkcs12-legacy']) put(`from-p12.${f}`, p12.entries, f);
	put('from-jceks-secret.pkcs12', jc.entries, 'pkcs12');
	put('o-chain.jks', read('o-chain.p12').entries, 'jks');
	put('truststore.pkcs12-nopass', jks.entries.filter((e) => e.kind === 'cert'), 'pkcs12-nopass', '');
	for (const alg of ['RSA-2048', 'EC-P256']) {
		const { key, cert } = await K.selfSigned({ cn: 'localhost', san: ['localhost', '127.0.0.1'], days: 365, alg });
		put(`selfsigned-${alg}.pkcs12`, [{ kind: 'key', alias: 'server', key, chain: [cert] }], 'pkcs12');
		put(`selfsigned-${alg}.jks`, [{ kind: 'key', alias: 'server', key, chain: [cert] }], 'jks');
	}
}, 60000);
afterAll(() => fs.rmSync(OUT, { recursive: true, force: true }));

const SCRIPT = `cd /w; for f in $(ls); do
  case $f in *nopass) pw="" ;; *) pw=newpass1 ;; esac
  case $f in *.jks) t=JKS ;; *) t=PKCS12 ;; esac
  n=$(keytool -list -keystore $f -storetype $t -storepass "$pw" 2>&1 </dev/null | grep -cE "Entry,")
  r=-
  if [ -n "$pw" ] && [ "$JAVA" != 8 ]; then rm -f /tmp/x.p12; r=$(keytool -importkeystore -noprompt -srckeystore $f -srcstoretype $t -srcstorepass $pw -destkeystore /tmp/x.p12 -deststoretype PKCS12 -deststorepass xxxxxx 2>&1 | grep -oE "[0-9]+ entries failed" | cut -d" " -f1); fi
  echo "$f $n $r"
done`;
const EXPECT = { 'from-jks.pkcs12': 3, 'from-jks.pkcs12-legacy': 3, 'from-jks.jks': 3, 'from-p12.pkcs12': 4, 'from-p12.pkcs12-legacy': 4, 'from-jceks-secret.pkcs12': 3, 'o-chain.jks': 1, 'truststore.pkcs12-nopass': 1, 'selfsigned-RSA-2048.pkcs12': 1, 'selfsigned-RSA-2048.jks': 1, 'selfsigned-EC-P256.pkcs12': 1, 'selfsigned-EC-P256.jks': 1 };

for (const v of ['8', '17', '21', '25'])
	it(`Java ${v} keytool: 저장한 12개 파일의 항목 수${v === '8' ? '' : ' · 키까지 꺼내 옮기기 (실패 0)'}`, () => {
		const r = spawnSync('docker', ['run', '--rm', '-e', `JAVA=${v}`, '-v', `${OUT}:/w`, `eclipse-temurin:${v}-jre`, 'sh', '-c', SCRIPT], { encoding: 'utf8' });
		const got = Object.fromEntries(r.stdout.trim().split('\n').map((l) => l.split(' ')).map(([f, n, failed]) => [f, [Number(n), failed]]));
		for (const [f, n] of Object.entries(EXPECT)) {
			assert.equal(got[f]?.[0], n, `Java ${v} ${f}: ${r.stdout}${r.stderr}`);
			if (v !== '8' && !f.endsWith('nopass')) assert.equal(got[f][1], '0', `Java ${v} ${f} 옮기기 실패`);
		}
	}, 300000);
