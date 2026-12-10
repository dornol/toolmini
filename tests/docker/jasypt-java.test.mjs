import { it, beforeAll } from 'vitest';
// jasypt.ts 단위 테스트. 기준값은 실제 jasypt 1.9.3 (Java 8·21) 이 만든 값 (../jasypt/java*.txt)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as J from '../../src/lib/jasypt.ts';
const D = new URL('../fixtures/jasypt/', import.meta.url).pathname;
// 실제 jasypt 1.9.3 jar (Maven Central, sha1 확인) 를 tests/.cache 에 받아 Java 8·21 에서 돌린다
const CACHE = new URL('../.cache/', import.meta.url).pathname;
const JAR = CACHE + 'jasypt-1.9.3.jar';
beforeAll(() => {
	fs.mkdirSync(CACHE, { recursive: true });
	if (!fs.existsSync(JAR)) execFileSync('curl', ['-sfLo', JAR, 'https://repo1.maven.org/maven2/org/jasypt/jasypt/1.9.3/jasypt-1.9.3.jar']);
	const sha1 = execFileSync('shasum', [JAR]).toString().split(' ')[0];
	assert.equal(sha1, '0d99ef9540f51c617f2a293b460f025d2ee563dd', 'jar 체크섬');
}, 120000);
const INPUT = 'jdbc:mysql://db:3306/app?user=root&pw=p@ss 한글 😀';
const PW = 'My$ecret-Pass 123';
const vectors = (f) => fs.readFileSync(D + f, 'utf8').trim().split('\n').map((l) => {
	const [algorithm, iv, output, it, value] = l.split('|');
	return { algorithm, iv: iv === 'RandomIvGenerator' ? 'random' : 'none', output, iterations: Number(it), value };
});
const t = (name, fn) => it(name, fn);

t('이 라이브러리로 암호화한 값을 Java jasypt 가 푼다 (모든 알고리즘 · IV · 출력)', async () => {
	const lines = [];
	for (const a of J.ALGORITHMS)
		for (const iv of J.needsIv(a) ? ['random'] : ['none', 'random'])
			for (const output of ['base64', 'hexadecimal']) {
				const o = { algorithm: a.id, iv, output, iterations: 1000, password: PW };
				const enc = await J.encrypt(INPUT, o);
				assert.equal(await J.decrypt(enc, o), INPUT);
				lines.push([a.id, iv === 'random' ? 'RandomIvGenerator' : 'NoIvGenerator', output, enc].join('|'));
			}
	fs.writeFileSync(CACHE + 'ours.txt', lines.join('\n') + '\n');
	const script = `cd /w; while IFS='|' read alg iv out v; do r=$(java -cp jasypt-1.9.3.jar org.jasypt.intf.cli.JasyptPBEStringDecryptionCLI input="$v" password="$PW" algorithm=$alg ivGeneratorClassName=org.jasypt.iv.$iv stringOutputType=$out verbose=false 2>&1); echo "$alg|$iv|$out|$r"; done < ours.txt`;
	for (const v of ['8', '21']) {
		const out = execFileSync('docker', ['run', '--rm', '-e', `PW=${PW}`, '-v', `${CACHE}:/w`, `eclipse-temurin:${v}-jre`, 'sh', '-c', script]).toString().trim().split('\n');
		assert.equal(out.length, lines.length);
		for (const l of out) assert.equal(l.split('|').slice(3).join('|'), INPUT, `Java ${v}: ${l}`);
	}
}, 300000);
