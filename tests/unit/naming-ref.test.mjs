import { it } from 'vitest';
// naming.ts·entity.ts 의 이름 규칙을 실제 구현과 맞춘다 (tests/fixtures/naming, make.sh·Docker 시험 naming 이 만듦):
// Hibernate 7.1(Spring Boot 4)·6.6(Spring Boot 3) 기본 물리 이름 규칙, Java 21 SourceVersion, Kotlin 2.5 컴파일러, Python inflection, staticcheck Go 약어
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as N from '../../src/lib/naming.ts';
import * as E from '../../src/lib/entity.ts';
import * as D from '../../src/lib/ddl.ts';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../fixtures/naming/${f}`, import.meta.url), 'utf8'));
const C = read('cases.json');
const J = read('ref-java.json');
const K = read('ref-kotlin.json');
const P = read('ref-python.json');

it('Spring Boot 기본 이름 규칙: Hibernate 7.1·6.6 CamelCaseToUnderscoresNamingStrategy 와 같다 (7 은 숫자도 소문자처럼, 마지막 글자 앞은 안 나눔)', () => {
	for (const f of C.fields) {
		assert.equal(E.bootPhysicalName(f, 7), J.physical[f], `7: ${f}`);
		assert.equal(E.bootPhysicalName(f, 6), J.physical6[f], `6: ${f}`);
	}
});

it('엔티티 @Column: name 을 안 적은 컬럼은 Spring Boot 3·4 어느 쪽에서도 필드 이름이 그 컬럼으로 바뀌고, 적은 것은 어느 한쪽에서 달라진다', () => {
	const wrong = [];
	for (const col of C.columns) {
		const field = N.camel(col);
		assert.ok(C.fields.includes(field), `cases.json fields 에 ${field} 가 없음 (make.sh 다시)`);
		const t = D.parseDdl(`CREATE TABLE t (pk bigint primary key, ${col} int);`).tables;
		const r = E.generateEntities(t, { ...E.DEFAULT_ENTITY, relations: false });
		const named = r.files.some((f) => f.code.includes(`name = "${col}"`));
		const differs = [J.physical[field], J.physical6[field]].some((p) => p !== col.toLowerCase());
		if (named !== differs) wrong.push(`${col} → ${field}: name ${named ? '적음' : '안 적음'}, Hibernate 7 ${J.physical[field]} · 6 ${J.physical6[field]}`);
	}
	assert.deepEqual(wrong, []);
});

// inflection 과 다른 것: 우리가 맞는 것(inflection 이 bonuses → bonuse, cookies → cooky 처럼 틀림)과 일부러 그대로 두는 것(data·media·settings 는 DB 에서 단수로 쓰임)
const OURS = {
	bonuses: 'bonus', cactuses: 'cactus', campus: 'campus', viruses: 'virus', cookies: 'cookie', lies: 'lie', pies: 'pie', ties: 'tie', leaves: 'leaf',
	criteria: 'criterion', data: 'data', media: 'media', metadata: 'metadata', settings: 'settings', sms: 'sms'
};
it('복수형 → 단수형: Python inflection 0.5.1 과 같다 (inflection 이 틀린 것·일부러 그대로 두는 것은 OURS)', () => {
	const diff = C.plurals.filter((w) => N.singular(w) !== (OURS[w] ?? P.singular[w])).map((w) => `${w}: 우리 ${N.singular(w)}, 기대 ${OURS[w] ?? P.singular[w]}`);
	assert.deepEqual(diff, []);
	for (const w of Object.keys(OURS)) assert.notEqual(OURS[w], P.singular[w], `${w} 는 이제 inflection 과 같음: OURS 에서 빼기`);
	assert.deepEqual(['order_items', 'tb_houses', 'menus', 'skus', 'sms_logs'].map(N.entityName), ['OrderItem', 'House', 'Menu', 'Sku', 'SmsLog']);
	assert.equal(E.generateEntities(D.parseDdl('CREATE TABLE houses (id bigint primary key);').tables).files[0].name, 'House.kt');
});

it('예약어: Java 는 SourceVersion.isKeyword, Kotlin 은 컴파일러가 프로퍼티 이름으로 거부하는 말과 같다', () => {
	assert.deepEqual([...N.JAVA_KEYWORDS].sort(), [...J.javaKeywords].sort());
	for (const [w, [, isName]] of Object.entries(J.java)) if (!w.includes('-')) assert.equal(N.javaIdent(w) === w, isName, w);
	assert.deepEqual([...N.KOTLIN_KEYWORDS].sort(), [...K.notPropertyNames].sort());
	for (const w of C.kotlinWords) assert.equal(N.kotlinIdent(w) === w, !K.notPropertyNames.includes(w), w);
});

it('Go 이름: staticcheck(ST1003) 의 약어는 모두 대문자', () => {
	assert.deepEqual(P.goInitialisms.filter((x) => N.goName(x.toLowerCase()) !== x), []);
	assert.equal(N.goName('owner_uid'), 'OwnerUID');
});
