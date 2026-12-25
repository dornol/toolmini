// download.ts: 내려받기 링크를 누르고, 객체 URL 은 곧바로가 아니라 조금 뒤에 해제한다 (document·URL 은 가짜).
// 형식 고르기의 정답은 Playwright 1.66 로 세 브라우저에서 내려받아 본 이름 (2026-12): Chromium 은 확장자 없는 이름을 text/plain 으로
// 받으면 .txt 를 붙인다 (.htpasswd → htpasswd.txt, id_ed25519 → id_ed25519.txt), octet-stream 이면 그대로. Firefox·WebKit 은 붙이지 않는다.
// 세 브라우저 모두 앞 점은 뗀다 (.env → env). 화면에서의 실제 내려받기는 tests/fixtures/widgets (/ssh .ppk → id_ed25519)
import { it, vi, beforeEach, afterEach } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as DL from '../../src/lib/download.ts';
const { downloadType, hiddenNote } = DL;

let clicks, revoked, created;
beforeEach(() => {
	clicks = [];
	revoked = [];
	created = [];
	vi.useFakeTimers();
	vi.stubGlobal('document', { createElement: () => ({ click() { clicks.push({ href: this.href, download: this.download }); } }) });
	vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => (created.push(b), `blob:fake/${created.length}`));
	vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => revoked.push(u));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

it('saveFile: 형식을 붙인 Blob 으로 받고, URL 은 클릭 뒤 바로 해제하지 않는다', async () => {
	DL.saveFile('a,b\n1,2', 'data.csv', 'text/csv');
	assert.deepEqual(clicks, [{ href: 'blob:fake/1', download: 'data.csv' }]);
	assert.equal(created[0].type, 'text/csv');
	assert.equal(await created[0].text(), 'a,b\n1,2');
	assert.deepEqual(revoked, []);
	vi.advanceTimersByTime(10_000);
	assert.deepEqual(revoked, ['blob:fake/1']);
});

it('saveFile: 기본 형식은 octet-stream (확장자 없는 id_rsa 에 .txt 가 붙지 않게)', () => {
	DL.saveFile('key', 'id_rsa');
	assert.equal(created[0].type, 'application/octet-stream');
});

it('saveUrl: 이미 있는 주소는 해제하지 않는다 (미리보기에서 계속 씀)', () => {
	DL.saveUrl('blob:preview/1', 'a.png');
	vi.advanceTimersByTime(60_000);
	assert.deepEqual(clicks, [{ href: 'blob:preview/1', download: 'a.png' }]);
	assert.deepEqual(revoked, []);
});

it('canvasToBlob: toBlob 을 Promise 로, 형식·품질을 넘긴다', async () => {
	const calls = [];
	const canvas = { toBlob: (cb, type, q) => (calls.push([type, q]), cb('BLOB')) };
	assert.equal(await DL.canvasToBlob(canvas), 'BLOB');
	assert.equal(await DL.canvasToBlob(canvas, 'image/webp', 0.8), 'BLOB');
	assert.deepEqual(calls, [['image/png', undefined], ['image/webp', 0.8]]);
});

it('text 형식을 넘겨도 확장자 없는 이름이면 octet-stream 으로 받는다: saveFile·saveBlob 둘 다, 내용은 그대로', async () => {
	DL.saveFile('user:$2y$...', '.htpasswd', 'text/plain');
	DL.saveBlob(new Blob(['key'], { type: 'text/plain' }), 'id_ed25519');
	DL.saveFile('a: 1', 'application.yml', 'text/plain;charset=utf-8');
	assert.deepEqual(created.map((b) => b.type), ['application/octet-stream', 'application/octet-stream', 'text/plain;charset=utf-8']);
	assert.deepEqual(await Promise.all(created.map((b) => b.text())), ['user:$2y$...', 'key', 'a: 1']);
	assert.deepEqual(clicks.map((c) => c.download), ['.htpasswd', 'id_ed25519', 'application.yml']);
});

it('확장자 없는 이름 + text/* → octet-stream, 확장자 있으면 넘긴 형식 그대로', () => {
	for (const n of ['id_ed25519', 'id_rsa', '.htpasswd', '.env', 'Dockerfile', 'known_hosts', 'authorized_keys', '..env'])
		for (const t of ['text/plain', 'text/plain;charset=utf-8', 'TEXT/PLAIN']) assert.equal(downloadType(n, t), 'application/octet-stream', `${n} ${t}`);
	for (const [n, t] of [['application.yml', 'text/plain;charset=utf-8'], ['a.txt', 'text/plain'], ['.env.local', 'text/plain'], ['notes.md', 'text/markdown'], ['x.csv', 'text/csv']]) assert.equal(downloadType(n, t), t, n);
	// text 가 아니면 건드리지 않는다
	for (const t of ['application/octet-stream', 'image/png', '', 'application/zip']) assert.equal(downloadType('id_rsa', t), t);
});

it('앞 점 파일만 이름을 바꾸라고 알린다', () => {
	assert.equal(hiddenNote('.htpasswd'), '브라우저가 앞의 점을 떼고 받습니다: 받은 파일 이름을 .htpasswd 로 바꾸세요');
	assert.equal(hiddenNote('.gitignore'), '브라우저가 앞의 점을 떼고 받습니다: 받은 파일 이름을 .gitignore 로 바꾸세요');
	assert.equal(hiddenNote('.env'), '브라우저가 앞의 점을 떼고 받습니다: 받은 파일 이름을 .env 로 바꾸세요');
	for (const n of ['application.yml', 'id_ed25519', 'env.yaml']) assert.equal(hiddenNote(n), '');
});

it('앞 점 파일을 받는 화면은 모두 알림을 보인다 (saveFile 에 점으로 시작하는 이름을 넘기는 곳)', () => {
	const files = ['src/routes/server-tools/+page.svelte', 'src/routes/password-hash/Htpasswd.svelte', 'src/routes/spring-config/Output.svelte', 'src/routes/spring-config/+page.svelte', 'src/routes/yaml/+page.svelte'];
	for (const f of files) {
		const s = fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
		assert.match(s, /hiddenNote\(/, f);
		assert.match(s, /class="text-base-content\/70 text-xs hidden-note"/, f);
	}
	// 점으로 시작하는 이름을 두 번째 인자로 바로 쓰는 saveFile 은 위 목록 밖에 없다 (나머지는 이름을 변수로 받는 곳)
	const all = fs.readdirSync(new URL('../../src/', import.meta.url), { recursive: true }).filter((f) => /\.(svelte|ts)$/.test(f));
	const direct = all.filter((f) => /saveFile\([^,]+, *'\.[A-Za-z]/.test(fs.readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8')));
	assert.deepEqual(direct.map((f) => `src/${f}`).sort(), ['src/routes/password-hash/Htpasswd.svelte', 'src/routes/server-tools/+page.svelte']);
});

it('downloadType 의 경계는 실제 브라우저와 같다: Playwright 1.66 에서 text/plain 으로 받아 보니 Chromium 만, 확장자 없는 이름에만 .txt 를 붙였다', () => {
	// 2026-12 측정: Chromium 은 Caddyfile → Caddyfile.txt, crontab → crontab.txt. 아래 확장자 있는 이름은 세 브라우저 모두 그대로
	for (const n of ['Caddyfile', 'crontab', 'Dockerfile', '.htpasswd', '.env'])
		assert.equal(downloadType(n, 'text/plain'), 'application/octet-stream', n);
	for (const n of ['nginx.conf', 'myapp.service', 'application.properties', 'my.cnf', 'docker-compose.yml', 'app.env', 'id_ed25519.pub', 'data.csv', 'notes.md', 'x.ini', 'site.conf.d', 'a.toml', 'k.pem', 'h.htpasswd', 'v1.2'])
		assert.equal(downloadType(n, 'text/plain'), 'text/plain', n);
});
