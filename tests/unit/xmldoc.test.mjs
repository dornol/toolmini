import { it } from 'vitest';
// xmldoc.ts 단위 테스트. libxml2·xmltodict 와 맞춘 것은 xmldoc-ref.test.mjs
import assert from 'node:assert/strict';
import * as X from '../../src/lib/xmldoc.ts';
import { DOCS } from '../fixtures/xml/gen.mjs';

it('정렬은 두 번 해도 같고, 압축한 것을 다시 정렬하면 처음 정렬과 같다', () => {
	for (const [k, src] of Object.entries(DOCS)) {
		const p = X.formatXml(src);
		assert.equal(X.formatXml(p), p, k);
		if (k !== 'pre' && k !== 'mixed') assert.equal(X.formatXml(X.minifyXml(src)), p, k);
	}
});

it('들여쓰기·빈 요소 모양·주석 빼기', () => {
	const src = '<a><!-- c --><b></b><c x="1"/></a>';
	assert.equal(X.formatXml(src, '\t'), '<a>\n\t<!-- c -->\n\t<b/>\n\t<c x="1"/>\n</a>\n');
	assert.equal(X.formatXml(src, '    ', false), '<a>\n    <!-- c -->\n    <b></b>\n    <c x="1"></c>\n</a>\n');
	assert.equal(X.minifyXml(src), '<a><!-- c --><b/><c x="1"/></a>');
	assert.equal(X.minifyXml(src, true), '<a><b/><c x="1"/></a>');
});

it('혼합 내용과 공백만 든 잎 요소는 안을 그대로 둔다', () => {
	assert.equal(X.formatXml('<r><p>a <b>b</b> c</p><q>  </q></r>'), '<r>\n  <p>a <b>b</b> c</p>\n  <q>  </q>\n</r>\n');
});

it('통계: 요소·속성 수, 깊이, 네임스페이스', () => {
	const d = X.parseXml(DOCS.soap);
	assert.deepEqual(d.stats, { elements: 7, attributes: 8, depth: 5, namespaces: ['http://schemas.xmlsoap.org/soap/envelope/', 'urn:example:orders'] });
	assert.deepEqual(X.namespacesOf(X.parseXml(DOCS.pom)), { d: 'http://maven.apache.org/POM/4.0.0', xsi: 'http://www.w3.org/2001/XMLSchema-instance' });
	assert.deepEqual(X.namespacesOf(d, 'x'), { soap: 'http://schemas.xmlsoap.org/soap/envelope/', m: 'urn:example:orders' });
});

it('DTD: 내부 엔티티는 풀지 않고 두며, 바깥 파일 엔티티(XXE 꼴)는 읽지 않는다고 알린다', () => {
	const d = X.parseXml('<!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r>&x;</r>');
	assert.equal(X.formatXml('<!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r>&x;</r>'), '<!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]>\n<r>&x;</r>\n');
	assert.ok(d.notes.some((n) => /XXE/.test(n)));
	assert.ok(d.notes.some((n) => /&x;/.test(n)));
	// 매개변수 엔티티(%)는 글에 쓸 수 없다
	assert.throws(() => X.parseXml('<!DOCTYPE r [<!ENTITY % p "x">]><r>&p;</r>'), /정의하지 않은 엔티티 &p;/);
});

it('오류 위치: 여러 줄·CRLF·BOM 에서도 줄과 칸', () => {
	const e = (s) => {
		try {
			X.parseXml(s);
		} catch (err) {
			return [err.line, err.col, err.message];
		}
	};
	assert.deepEqual(e('<a>\r\n  <b>\r\n</a>').slice(0, 2), [3, 1]);
	assert.deepEqual(e('﻿<a>\n <b x="1" x="2"/></a>').slice(0, 2), [2, 11]);
	assert.match(e('<a>\n  <b>')[2], /^2줄 3칸: <b> 의 닫는 태그 <\/b> 가 없습니다$/);
	assert.match(e('<a x="1')[2], /속성 x 의 값이 끝나지 않았습니다/);
	assert.match(e('<a')[2], /<a> 시작 태그가 끝나지 않았습니다/);
	assert.match(e('<?xml version="2.0"?><a/>')[2], /지원하지 않는 XML 버전 2\.0/);
	assert.match(e('<?xml encoding="UTF-8"?><a/>')[2], /version 이 없습니다/);
	assert.match(e('<a><?xml version="1.0"?></a>')[2], /맨 앞에만/);
	assert.match(e('<a><!DOCTYPE b></a>')[2], /주석·CDATA 만/);
	assert.match(e('<a></b >')[2], /<\/b> 가 여는 태그 <a>/);
	assert.match(e('<a>\uD800</a>')[2], /U\+D800/);
});

it('XML 이름: 한글·밑줄·점·하이픈·콜론은 되고, 숫자·하이픈으로 시작하면 안 된다', () => {
	assert.doesNotThrow(() => X.parseXml('<_가.b-c:d e.f="1"/>'));
	assert.throws(() => X.parseXml('<-a/>'), /요소 이름/);
	assert.throws(() => X.parseXml('<a 1b="x"/>'), /속성 이름/);
});

it('XML → JSON → XML 은 같은 JSON 으로 돌아온다', () => {
	for (const [k, src] of Object.entries(DOCS)) {
		if (['mixed', 'doctype', 'pre'].includes(k)) continue;
		const j = X.xmlToJson(src);
		assert.deepEqual(X.xmlToJson(X.jsonToXml(j)), j, k);
	}
});

it('JSON → XML: 들여쓰기 없음·선언 빼기, 이름 검사', () => {
	assert.equal(X.jsonToXml({ a: { b: [1, 2] } }, '', false), '<a><b>1</b><b>2</b></a>');
	assert.equal(X.jsonToXml({ a: { '@x': true, '#text': 0 } }, '  ', false), '<a x="true">0</a>');
	assert.throws(() => X.jsonToXml({ a: { 'b c': 1 } }), /"b c" 는 XML 요소/);
	assert.throws(() => X.jsonToXml({}), /지금 0개\)/);
	assert.throws(() => X.jsonToXml('x'), /객체여야/);
});

it('홈 화면 추천용 XML 판별', () => {
	for (const s of Object.values(DOCS)) if (!s.startsWith('﻿')) assert.ok(X.looksLikeXml(s), s.slice(0, 40));
	for (const s of ['<div>', 'a < b > c', '{"a":1}', '<<<', 'List<String> x = new ArrayList<>();']) assert.ok(!X.looksLikeXml(s), s);
});
