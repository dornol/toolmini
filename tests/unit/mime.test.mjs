import { it } from 'vitest';
// mime.ts (/http MIME 탭): nginx·Tomcat·Spring 열이 실제 파일(tests/fixtures/mime/ref.json: make.sh·Docker 시험 mime)과 같은지
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MIME, mimeNotes, searchMime, parseContentType } from '../../src/lib/mime.ts';

const FX = new URL('../fixtures/mime/', import.meta.url);
const REF = JSON.parse(fs.readFileSync(new URL('ref.json', FX), 'utf8'));

it(`확장자 ${MIME.length}개: nginx 1.29·Tomcat 10.1·spring-web 6.2 가 보내는 값과 같음`, () => {
	assert.deepEqual(MIME.map((r) => r.ext), fs.readFileSync(new URL('exts.txt', FX), 'utf8').split(/\s+/).filter(Boolean));
	for (const r of MIME) assert.deepEqual({ nginx: r.nginx, tomcat: r.tomcat, spring: r.spring }, REF[r.ext], r.ext);
	// 표준 값은 모두 형식/부형식
	for (const r of MIME) assert.match(r.std, /^[a-z]+\/[\w.+-]+$/, r.ext);
});

it('알림: 빠진 것·다른 것에 고칠 설정', () => {
	const row = (e) => MIME.find((r) => r.ext === e);
	const mjs = mimeNotes(row('mjs'));
	assert.match(mjs[0], /types \{ text\/javascript mjs; \}/);
	assert.match(mjs.at(-1), /Failed to load module script/);
	assert.deepEqual(mimeNotes(row('png')), []);
	assert.match(mimeNotes(row('xml')).join('\n'), /서버마다 다릅니다: text\/xml · application\/xml/);
	assert.match(mimeNotes(row('yaml')).join('\n'), /server\.mime-mappings\.yaml=application\/yaml/);
});

it('찾기: 확장자·파일 이름·Content-Type', () => {
	assert.deepEqual(searchMime('.JS').map((r) => r.ext), ['js']);
	assert.deepEqual(searchMime('backup/app.tar.gz').map((r) => r.ext), ['gz']);
	assert.ok(searchMime('text/javascript; charset=utf-8').some((r) => r.ext === 'mjs'));
	assert.ok(searchMime('엑셀'.replace('엑셀', 'excel')).some((r) => r.ext === 'xlsx'));
	assert.equal(searchMime('').length, MIME.length);
});

it('Content-Type 읽기와 흔한 실수', () => {
	assert.deepEqual(parseContentType('Content-Type: text/html; charset="UTF-8"'), { type: 'text/html', params: { charset: 'UTF-8' }, notes: [] });
	assert.match(parseContentType('text/plain').notes[0], /charset 이 없어/);
	assert.match(parseContentType('multipart/form-data').notes[0], /boundary/);
	assert.match(parseContentType('application/json; charset=euc-kr').notes[0], /RFC 8259/);
	assert.equal(parseContentType('not a type'), null);
});
