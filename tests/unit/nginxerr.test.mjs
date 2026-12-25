import { it } from 'vitest';
// /nginx 의 error.log · nginx -t 읽기 (nginxerr.ts). 정답: tests/fixtures/nginxerr/make.sh 가 app.conf 의 경로마다 정한 오류를 실제 nginx
// (1.24·1.26·1.28·mainline 은 alpine, 1.28 은 debian) 에서 일으켜 받은 error.log 와 그 요청의 응답 코드(curl), 망가진 설정 다섯의 nginx -t
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isNginxError, parseNginxError, nginxHints, pathOf, KINDS } from '../../src/lib/nginxerr.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/nginxerr/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const vers = ['nginx-1.24', 'nginx-1.26', 'nginx-1.28', 'nginx-1.28-debian', 'nginx-mainline'];
const answer = (v) => read(`${v}.answer.txt`).trim().split('\n').map((l) => l.split(' '));
// 경로마다 nginx 가 남겨야 하는 풀이 (/pool 은 두 번: 처음엔 거부, 두 번째는 모두 죽음)
const WANT = { '/refused': 'refused', '/connect-timeout': 'connect-timeout', '/read-timeout': 'read-timeout', '/closed': 'premature', '/bigheader': 'bigheader', '/pool': 'nolive', '/missing.html': 'notfound', '/secret.txt': 'perm-open', '/dir/': 'dirindex', '/spa/x': 'cycle', '/limited': 'limit', '/upload': 'toolarge' };

it('fixture: 판 다섯이 같은 응답 코드, nginx 1.24·1.26·1.28·1.31', () => {
	const a = answer(vers[0]);
	assert.deepEqual(a.map(([p]) => p), ['/refused', '/connect-timeout', '/read-timeout', '/closed', '/bigheader', '/pool', '/pool', '/missing.html', '/secret.txt', '/dir/', '/spa/x', '/limited', '/limited', '/upload']);
	for (const v of vers) assert.deepEqual(answer(v), a, v);
	assert.deepEqual(vers.map((v) => /nginx\/(\d+\.\d+)/.exec(read(`${v}.version.txt`))[1]), ['1.24', '1.26', '1.28', '1.28', '1.31']);
});

it('경로마다 풀이가 하나, 그 풀이의 응답 코드가 curl 이 받은 것과 같다', () => {
	for (const v of vers) {
		const evs = parseNginxError(read(`${v}.error.txt`));
		const status = Object.fromEntries(KINDS.map((k) => [k.id, k.status]));
		for (const [path, code] of answer(v)) {
			if (path === '/limited' && code === '200') continue;
			const mine = evs.filter((e) => pathOf(e) === path && e.kind && e.kind !== 'disabled');
			const last = mine[mine.length - 1];
			assert.equal(last?.kind, WANT[path], `${v} ${path}: ${mine.map((e) => e.msg).join(' | ')}`);
			assert.equal(String(status[last.kind]), code, `${v} ${path}`);
		}
		// 풀이 없는 오류 줄은 없다 (info·notice 는 연결 닫힘 같은 잡음)
		assert.deepEqual(evs.filter((e) => !e.kind && !['info', 'notice'].includes(e.level)).map((e) => e.msg), [], v);
		// 맥락 칸: client·server·request·host, 백엔드 오류에는 upstream
		const r = evs.find((e) => e.kind === 'refused');
		assert.deepEqual([r.client, r.server, r.request, r.host, r.upstream], ['127.0.0.1', 'localhost', 'GET /refused HTTP/1.1', 'localhost', 'http://127.0.0.1:9/refused'], v);
		assert.equal(evs.find((e) => e.kind === 'toolarge').request, 'POST /upload HTTP/1.1', v);
		assert.equal(evs.filter((e) => e.kind === 'disabled').length, 2, v);
	}
	// 오류 문구의 괄호 안은 C 라이브러리 말: musl 과 glibc
	assert.match(read('nginx-1.28.error.txt'), /\(110: Operation timed out\)/);
	assert.match(read('nginx-1.28-debian.error.txt'), /\(110: Connection timed out\)/);
});

it('알림: 종류마다 하나, 몇 번·경로·백엔드', () => {
	for (const v of vers) {
		const h = nginxHints(parseNginxError(read(`${v}.error.txt`)));
		assert.deepEqual(h.map((x) => x.title), [
			'백엔드가 연결을 거부 (502) — 3번',
			'백엔드에 연결하다 시간 초과 (504) — 1번',
			'백엔드가 제때 답하지 않음 (504) — 1번',
			'백엔드가 응답 도중 연결을 끊음 (502) — 1번',
			'백엔드 응답 헤더가 버퍼보다 큼 (502) — 1번',
			'upstream 의 서버가 모두 죽음으로 표시됨 (502) — 1번',
			'upstream 서버를 잠시 뺌 (max_fails) — 2번',
			'요청 본문이 client_max_body_size 보다 큼 (413) — 1번',
			'파일을 읽을 권한이 없음 (403) — 1번',
			'없는 파일 (404) — 1번',
			'폴더에 index 파일이 없음 (403) — 1번',
			'내부 이동이 끝없이 돎 (500) — 1번',
			'limit_req 로 요청을 막음 (503) — 1번'
		], v);
		assert.match(h[0].body, /^경로: \/pool 2번, \/refused 1번 · 백엔드: http:\/\/127\.0\.0\.1:9 2번, http:\/\/127\.0\.0\.1:10 1번\. /, v);
		assert.match(h[1].body, /^경로: \/connect-timeout 1번 · 백엔드: http:\/\/10\.255\.255\.1:81 1번\. /, v);
	}
});

it('nginx -t: 다섯 경우 (모르는 지시자·; 빠짐·이름 못 풂·겹친 location·포트 사용 중), 같은 말 두 줄은 하나로', () => {
	const want = {
		unknown: ['error', /^설정 오류로 nginx 가 뜨지 않음: unknown directive "proxy_passs" in \/etc\/nginx\/conf\.d\/app\.conf:14$/, /「proxy_passs」 은 없는 지시자/],
		host: ['error', /^설정 오류로 nginx 가 뜨지 않음: host not found in upstream "backend-missing\.invalid" in \/etc\/nginx\/conf\.d\/app\.conf:16$/, /시작할 때 proxy_pass·upstream 의 이름\(backend-missing\.invalid\)/],
		duplicate: ['error', /^설정 오류로 nginx 가 뜨지 않음: duplicate location "\/closed" in /, /같은 location \/closed 이 두 번/],
		bind: ['error', /^설정 오류로 nginx 가 뜨지 않음: bind\(\) to 0\.0\.0\.0:80 failed \(98: Address (already )?in use\)$/, /ss -ltnp/],
		semicolon: ['warning', /^server_name 에 이상한 글자: server name "\/srv\/www" has suspicious symbols in \/etc\/nginx\/conf\.d\/app\.conf:8$/, /^\/etc\/nginx\/conf\.d\/app\.conf:8 의 server_name 줄 끝에 ; 가 빠져 다음 줄\(\/srv\/www\)까지/]
	};
	for (const v of vers)
		for (const [c, [level, title, body]] of Object.entries(want)) {
			const t = read(`${v}.t-${c}.txt`);
			const evs = parseNginxError(t);
			assert.equal(evs.filter((e) => e.level === 'emerg' || e.level === 'warn').length, 1, `${v} ${c}`);
			const h = nginxHints(evs);
			assert.equal(h.length, 1, `${v} ${c}`);
			assert.equal(h[0].level, level, `${v} ${c}`);
			assert.match(h[0].title, title, `${v} ${c}`);
			assert.match(h[0].body, body, `${v} ${c}`);
		}
});

it('같은 오류가 정말 되풀이되면 그대로 센다 (시각 있는 줄끼리는 합치지 않음), 쿼리 뺀 경로', () => {
	const line = read('nginx-1.28.error.txt').split('\n').find((l) => / \*1 connect\(\) failed/.test(l));
	const three = [line, line, line.replace('GET /refused HTTP', 'GET /refused?id=7 HTTP')].join('\n');
	const evs = parseNginxError(three);
	assert.equal(evs.length, 3);
	assert.deepEqual(evs.map(pathOf), ['/refused', '/refused', '/refused']);
	assert.equal(nginxHints(evs)[0].title, '백엔드가 연결을 거부 (502) — 3번');
});

it('다른 흔한 오류 문구 (실제 nginx 문구 그대로): reset·SELinux·이름 풀기·worker_connections·열린 파일·SSL·limit_conn', () => {
	const at = (msg) => `2026/12/25 10:00:00 [error] 7#7: *3 ${msg}, client: 10.0.0.5, server: app, request: "GET /api HTTP/1.1", upstream: "http://10.0.0.9:8080/api", host: "app"`;
	const kind = (msg) => parseNginxError(at(msg))[0].kind;
	assert.equal(kind('recv() failed (104: Connection reset by peer) while reading response header from upstream'), 'reset');
	assert.equal(kind('connect() to 10.0.0.9:8080 failed (13: Permission denied) while connecting to upstream'), 'perm-connect');
	assert.equal(kind('backend could not be resolved (3: Host not found)'), 'resolve');
	assert.equal(kind('no resolver defined to resolve backend'), 'resolve');
	assert.equal(kind('SSL_do_handshake() failed (SSL: error:0A00010B:SSL routines::wrong version number) while SSL handshaking to upstream'), 'ssl');
	assert.equal(kind('limiting connections by zone "addr"'), 'limitconn');
	// 헤더는 왔는데 본문을 읽다 시간 초과
	assert.equal(kind('upstream timed out (110: Connection timed out) while reading upstream'), 'read-timeout');
	assert.equal(parseNginxError('2026/12/25 10:00:00 [alert] 7#7: 1024 worker_connections are not enough')[0].kind, 'workers');
	assert.equal(parseNginxError('2026/12/25 10:00:00 [crit] 7#7: accept4() failed (24: Too many open files)')[0].kind, 'nofile');
	assert.equal(nginxHints(parseNginxError(at('connect() to 10.0.0.9:8080 failed (13: Permission denied) while connecting to upstream')))[0].body.includes('httpd_can_network_connect'), true);
});

it('알아보기·홈 감지: error.log·nginx -t 는 /nginx 오류 로그 탭, 설정 파일·다른 로그는 아님', () => {
	for (const v of vers)
		for (const f of ['error', 't-unknown', 't-host', 't-duplicate', 't-bind', 't-semicolon']) {
			const t = read(`${v}.${f}.txt`);
			assert.ok(isNginxError(t), `${v} ${f}`);
			const top = detect(t)[0];
			assert.deepEqual([top.slug, top.target, top.score], ['nginx', 'errlog', 95], `${v} ${f}`);
		}
	const conf = read('app.conf');
	assert.equal(isNginxError(conf), false);
	assert.deepEqual([detect(conf)[0].slug, detect(conf)[0].target], ['nginx', 'read']);
	assert.equal(isNginxError('2026-12-25 10:00:00.123 ERROR 1 --- [main] o.s.b.SpringApplication : failed'), false);
	assert.deepEqual(parseNginxError('hello'), []);
	// 다른 로그에 nginx 줄이 하나 섞인 것은 nginx 로그가 아니다 (한 줄만 붙인 것은 맞음)
	const one = read('nginx-1.28.error.txt').split('\n')[0];
	const spring = ['2026-12-25T10:00:00.123+09:00  INFO 1 --- [main] o.s.b.SpringApplication : Started', '2026-12-25T10:00:01.123+09:00  WARN 1 --- [main] o.s.b.SpringApplication : slow', one, '2026-12-25T10:00:02.123+09:00 ERROR 1 --- [main] o.s.b.SpringApplication : failed'].join('\n');
	assert.equal(isNginxError(spring), false);
	assert.equal(isNginxError(one), true);
});
