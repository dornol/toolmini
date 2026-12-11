import { it } from 'vitest';
// jasypt.ts 단위 테스트. 기준값은 실제 jasypt 1.9.3 (Java 8·21) 이 만든 값 (../jasypt/java*.txt)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as J from '../../src/lib/jasypt.ts';
const D = new URL('../fixtures/jasypt/', import.meta.url).pathname;
const INPUT = 'jdbc:mysql://db:3306/app?user=root&pw=p@ss 한글 😀';
const PW = 'My$ecret-Pass 123';
const vectors = (f) => fs.readFileSync(D + f, 'utf8').trim().split('\n').map((l) => {
	const [algorithm, iv, output, it, value] = l.split('|');
	return { algorithm, iv: iv === 'RandomIvGenerator' ? 'random' : 'none', output, iterations: Number(it), value };
});
// 추정 시험은 6.x 반복(210,000·600,000)까지 시도해 오래 걸린다. CI(느린 러너)에서도 넉넉하게
const t = (name, fn) => it(name, fn, 600000);

t('Java 8·21 jasypt 가 만든 120개 값을 모두 푼다 (알고리즘 15종 중 10종 × IV × 출력 × 반복)', async () => {
	for (const f of ['java8.txt', 'java21.txt']) {
		const v = vectors(f);
		assert.equal(v.length, 60);
		for (const x of v) assert.equal(await J.decrypt(x.value, { ...x, password: PW }), INPUT, `${f} ${x.algorithm} ${x.iv} ${x.output} ${x.iterations}`);
	}
});

t('ENC(...) 감싸기·공백·줄바꿈은 벗긴다, 소문자 16진수도', async () => {
	const x = vectors('java21.txt').find((v) => v.output === 'hexadecimal' && v.algorithm === 'PBEWithMD5AndDES');
	assert.equal(await J.decrypt(`  ENC(${x.value})\n`, { ...x, password: PW }), INPUT);
	assert.equal(await J.decrypt(x.value.toLowerCase(), { ...x, password: PW }), INPUT);
	const y = vectors('java21.txt')[0];
	assert.equal(await J.decrypt(y.value.replace(/(.{20})/g, '$1\n'), { ...y, password: PW }), INPUT);
});

t('같은 평문도 매번 다른 값 (무작위 salt), 길이는 salt + IV + 블록', async () => {
	const o = { algorithm: 'PBEWITHHMACSHA512ANDAES_256', iv: 'random', output: 'base64', iterations: 1000, password: 'pw' };
	const a = await J.encrypt('hello', o), b = await J.encrypt('hello', o);
	assert.notEqual(a, b);
	assert.equal(atob(a).length, 16 + 16 + 16);
	const d = await J.encrypt('hello', { ...o, algorithm: 'PBEWithMD5AndDES', iv: 'none' });
	assert.equal(atob(d).length, 8 + 8);
	assert.equal(await J.decrypt(await J.encrypt('', o), o), '');
});

t('틀린 비밀번호·설정은 오류, 비 ASCII 비밀번호·AES+NoIv 거부', async () => {
	const x = vectors('java21.txt')[0];
	await assert.rejects(() => J.decrypt(x.value, { ...x, password: 'wrong' }), /풀지 못했습니다/);
	await assert.rejects(() => J.decrypt(x.value, { ...x, password: PW, algorithm: 'PBEWithMD5AndDES', iv: 'none' }), J.JasyptError);
	await assert.rejects(() => J.decrypt(x.value, { ...x, password: PW, iterations: 999 }), /풀지 못했습니다/);
	await assert.rejects(() => J.encrypt('x', { ...x, password: '한글비번' }), /ASCII/);
	await assert.rejects(() => J.encrypt('x', { ...x, password: '' }), /비밀번호를 넣으세요/);
	await assert.rejects(() => J.encrypt('x', { ...x, password: PW, iv: 'none' }), /RandomIvGenerator/);
	await assert.rejects(() => J.encrypt('x', { ...x, password: PW, algorithm: 'AES' }), /지원하지 않는 알고리즘/);
	await assert.rejects(() => J.decrypt('@@@', { ...x, password: PW }), /Base64/);
	await assert.rejects(() => J.decrypt('ENC(AAAA)', { ...x, password: PW }), /길이가 맞지 않습니다/);
	await assert.rejects(() => J.decrypt('xyz', { ...x, password: PW, output: 'hexadecimal' }), /16진수/);
	// 알고리즘 이름은 대소문자 무시
	assert.equal(await J.decrypt(x.value, { ...x, algorithm: x.algorithm.toLowerCase(), password: PW }), INPUT);
});

t('알고리즘 추정: 2.x·3.x·3.x 에 PBEWithMD5AndDES+RandomIv 같은 흔한 실수', async () => {
	// 추정은 조합마다 키를 다시 만들어 느리다 (로컬 약 3초/값, CI 는 2배쯤). 알고리즘·IV 조합마다 하나씩, 출력 형식은 번갈아
	const seen = new Map();
	for (const x of vectors('java21.txt').filter((x) => x.iterations === 1000)) {
		const k = `${x.algorithm}|${x.iv}`;
		const want = seen.size % 2 ? 'hexadecimal' : 'base64';
		if (!seen.has(k) || (seen.get(k).output !== want && x.output === want)) seen.set(k, x);
	}
	const v = [...seen.values()];
	assert.equal(v.length, 15);
	assert.ok(v.some((x) => x.output === 'hexadecimal') && v.some((x) => x.output === 'base64'));
	for (const x of v) {
		const g = await J.guess(x.value, PW);
		assert.ok(g.length >= 1, `${x.algorithm} ${x.iv} ${x.output}: 못 찾음`);
		assert.ok(g.some((r) => r.options.algorithm === x.algorithm && r.options.iv === x.iv && r.options.output === x.output && r.plain === INPUT), `${x.algorithm} ${x.iv} ${x.output}: ${JSON.stringify(g.map((r) => r.options))}`);
		assert.ok(g.length <= 2, `${x.algorithm} 후보가 너무 많음 ${g.length}`);
	}
	const odd = vectors('java21.txt').find((x) => x.iterations === 7);
	assert.equal((await J.guess(odd.value, PW)).length, 0);
	assert.ok((await J.guess(odd.value, PW, [1000, 7])).some((r) => r.options.iterations === 7));
});

t('설정 파일: ENC(...) 모두 풀기·DEC(...) 모두 암호화, 실패 줄 알려 줌', async () => {
	const o = { algorithm: 'PBEWITHHMACSHA512ANDAES_256', iv: 'random', output: 'base64', iterations: 1000, password: PW };
	const yml = `spring:
  datasource:
    url: jdbc:mysql://db/app
    username: DEC(app_user)
    password: DEC(p@ss(word)) # 괄호 포함
  mail:
    password: "DEC(메일 비번)"
api-key: DEC(abc)
plain: keep`;
	const e = await J.convertConfig(yml, o, 'encrypt');
	assert.equal(e.count, 4);
	assert.equal(e.failures.length, 0);
	assert.doesNotMatch(e.text, /DEC\(/);
	assert.match(e.text, /# 괄호 포함/);
	assert.match(e.text, /password: "ENC\([A-Za-z0-9+/=]+\)"/);
	const d = await J.convertConfig(e.text, o, 'decrypt');
	assert.equal(d.text, yml.replace(/DEC\(((?:[^()]|\([^()]*\))*)\)/g, '$1'));
	const broken = e.text.replace('api-key: ENC(', 'api-key: ENC(AAAA');
	const b = await J.convertConfig(broken, o, 'decrypt');
	assert.equal(b.count, 3);
	assert.equal(b.failures.length, 1);
	assert.equal(b.failures[0].line, 8);
	// properties
	const props = 'db.password=DEC(secret)\nother=1';
	const pe = await J.convertConfig(props, o, 'encrypt');
	assert.equal((await J.convertConfig(pe.text, o, 'decrypt')).text, 'db.password=secret\nother=1');
});

t('설정 예시·CLI 명령', async () => {
	const o = J.PRESETS.find((p) => p.id === 'boot2').options;
	const s = J.springSnippet(o);
	assert.match(s, /algorithm: PBEWithMD5AndDES/);
	assert.match(s, /iv-generator-classname: org\.jasypt\.iv\.NoIvGenerator/);
	assert.match(J.cliCommand(J.PRESETS.find((p) => p.id === 'boot3').options, 'decrypt', "ENC(ab'c)"), /JasyptPBEStringDecryptionCLI input='ab'\\''c' .*algorithm=PBEWITHHMACSHA512ANDAES_256 .*RandomIvGenerator/);
});


t('jasypt-spring-boot 6.x 기본 (SecureRandom salt·IV, 반복 210,000·600,000) 값 풀기·추정', async () => {
	for (const x of vectors('java-boot6.txt')) {
		assert.equal(await J.decrypt(x.value, { ...x, password: PW }), INPUT, x.algorithm);
		await assert.rejects(() => J.decrypt(x.value, { ...x, iterations: 1000, password: PW }), /풀지 못했습니다/);
		const g = await J.guess(x.value, PW, [1000]);
		assert.ok(g.some((r) => r.options.algorithm === x.algorithm && r.options.iterations === x.iterations), `${x.algorithm}: ${JSON.stringify(g.map((r) => r.options))}`);
	}
	assert.equal(J.boot6Iterations('PBEWITHHMACSHA512ANDAES_256'), 210000);
	assert.equal(J.boot6Iterations('PBEWithMD5AndDES'), 600000);
	assert.deepEqual(J.PRESETS.map((p) => [p.id, p.options.iterations]), [['boot3', 1000], ['boot6', 210000], ['boot2', 1000]]);
	assert.match(J.springSnippet(J.PRESETS[1].options), /key-obtention-iterations: 210000/);
});

t('WebCrypto 없이(@noble)도 같은 결과: 3.x·6.x·2.x 값', async () => {
	J.setWebCrypto(false);
	try {
		const v = [...vectors('java21.txt').filter((x) => x.iterations === 1000 && x.output === 'base64').slice(0, 6), ...vectors('java-boot6.txt')];
		for (const x of v) assert.equal(await J.decrypt(x.value, { ...x, password: PW }), INPUT, x.algorithm);
		const o = { ...J.PRESETS[1].options, password: PW };
		J.setWebCrypto(true);
		const enc = await J.encrypt('abc', o);
		J.setWebCrypto(false);
		assert.equal(await J.decrypt(enc, o), 'abc');
	} finally {
		J.setWebCrypto(true);
	}
});

