import { it } from 'vitest';
// /server-tools 의 lsof · /proc/<pid>/fd 읽기 (lsof.ts). 정답: tests/fixtures/lsof/make.sh 가 fds.py 로 정한 수의 파일·소켓·파이프를 열어 둔 채
// 배포판 넷 (lsof 4.94~4.99) 에서 lsof 네 가지와 ls -l /proc/<pid>/fd 를 찍고, /proc 의 readlink·stat 으로 센 답(answer.txt)과 함께 받은 것
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isLsof, parseLsof, summarize, lsofHints, isRealFd } from '../../src/lib/lsof.ts';
import { detect } from '../../src/lib/detect.ts';

const D = new URL('../fixtures/lsof/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, D), 'utf8');
const distros = ['alpine-3.20', 'debian-12', 'rocky-9', 'ubuntu-24.04'];
const answer = (d) => {
	const a = { deleted: [] };
	for (const l of read(`${d}.answer.txt`).trim().split('\n')) {
		const [k, ...v] = l.split(' ');
		if (k === 'deleted') a.deleted.push({ fd: v[0], size: +v[1], name: v[2] });
		else a[k] = +v[0];
	}
	return a;
};
const mine = (d, kind) => {
	const ps = summarize(parseLsof(read(`${d}.${kind}.txt`)));
	return kind === 'proc-fd' ? ps[0] : ps.find((p) => p.pid === answer(d).pid);
};

it('fixture: 배포판 넷, lsof 4.94·4.95·4.99, 답은 넷 다 같다 (fd 64·app.log 40·소켓 11·파이프 7·지운 파일 둘)', () => {
	assert.equal(fs.readdirSync(D).filter((f) => f.endsWith('.txt')).length, distros.length * 7);
	assert.deepEqual(distros.map((d) => read(`${d}.version.txt`).trim().split(' ')[1]), ['4.99.3', '4.95.0', '4.94.0', '4.95.0']);
	for (const d of distros) {
		const a = answer(d);
		assert.deepEqual([a.fds, a['app.log'], a.sockets, a.pipes], [64, 40, 11, 7], d);
		assert.deepEqual(a.deleted.map((x) => [x.name, x.size]), [['/data/big.bin', 8 << 20], ['/data/old.log', 2 << 20]], d);
	}
});

it('lsof -p·-nP·모든 프로세스: fd 수·같은 파일·소켓·파이프·지운 파일과 크기·fd 번호가 /proc 의 답과 같다', () => {
	for (const d of distros)
		for (const kind of ['lsof-p', 'lsof-nP', 'lsof-all']) {
			const a = answer(d);
			const p = mine(d, kind);
			const k = `${d} ${kind}`;
			assert.equal(p.cmd, 'python3', k);
			assert.equal(p.fds, a.fds, k);
			assert.deepEqual(p.same[0], ['/data/app.log', a['app.log']], k);
			assert.equal(p.byType.socket, a.sockets, k);
			assert.equal(p.byType.pipe, a.pipes, k);
			assert.deepEqual(p.deleted.map((f) => [f.name, f.size, f.fd.replace(/\D+$/, '')]), a.deleted.map((x) => [x.name, x.size, x.fd]), k);
			// 프로세스 줄 (cwd·rtd·txt·mem) 은 fd 가 아니다
			const rows = parseLsof(read(`${d}.${kind}.txt`)).fds.filter((f) => f.pid === a.pid);
			assert.ok(rows.length > a.fds, k);
			assert.deepEqual([...new Set(rows.filter((f) => !isRealFd(f)).map((f) => f.fd))].sort(), ['cwd', 'mem', 'rtd', 'txt'], k);
		}
	// 모든 프로세스: 파이썬 말고도 sh·lsof 자신이 있다, fd 가 많은 순서
	const all = summarize(parseLsof(read('debian-12.lsof-all.txt')));
	assert.ok(all.length >= 3);
	assert.equal(all[0].cmd, 'python3');
	// 이름 풀기: -p 는 localhost, -nP 는 127.0.0.1, NAME 칸의 빈칸(「(LISTEN)」)까지 이름
	const names = (f) => parseLsof(read(f)).fds.filter((x) => x.type === 'IPv4').map((x) => x.name);
	assert.ok(names('debian-12.lsof-p.txt').includes('localhost:18080 (LISTEN)'));
	assert.ok(names('debian-12.lsof-nP.txt').includes('127.0.0.1:18080 (LISTEN)'));
	assert.equal(names('debian-12.lsof-nP.txt').filter((n) => / \(ESTABLISHED\)$/.test(n)).length, 10);
});

it('lsof -a +L1: 지운 파일 둘만 (NLINK 칸이 끼어도 크기·이름이 제자리)', () => {
	for (const d of distros) {
		const l = parseLsof(read(`${d}.lsof-L1.txt`));
		assert.deepEqual(l.fds.map((f) => [f.name, f.size, f.deleted]), [['/data/big.bin', 8 << 20, true], ['/data/old.log', 2 << 20, true]], d);
		// NLINK 0 만으로도 지운 것 (이름 끝 「(deleted)」 가 없어도)
		assert.ok(parseLsof(read(`${d}.lsof-L1.txt`).replace(/ \(deleted\)/g, '')).fds.every((f) => f.deleted), d);
	}
});

it('ls -l /proc/<pid>/fd: fd 수·같은 파일·소켓·파이프·지운 파일 (크기는 모름)', () => {
	for (const d of distros) {
		const a = answer(d);
		const p = mine(d, 'proc-fd');
		assert.equal(parseLsof(read(`${d}.proc-fd.txt`)).from, 'proc', d);
		assert.equal(p.fds, a.fds, d);
		assert.deepEqual(p.same[0], ['/data/app.log', 40], d);
		assert.deepEqual([p.byType.socket, p.byType.pipe], [a.sockets, a.pipes], d);
		assert.deepEqual(p.deleted.map((f) => [f.name, f.size, f.fd]), [['/data/big.bin', null, '43r'], ['/data/old.log', null, '44r']], d);
		// 권한으로 모드: lr-x → r, l-wx → w, lrwx (소켓) → u
		const fds = parseLsof(read(`${d}.proc-fd.txt`)).fds;
		assert.deepEqual([fds.find((f) => f.name === '/dev/null').fd, fds.find((f) => f.name === '/tmp/ready').fd], ['0r', '1w'], d);
		assert.ok(fds.filter((f) => f.type === 'sock').every((f) => /^\d+u$/.test(f.fd)), d);
	}
});

it('알림: 지운 파일 (크기 합·누가·fd), 같은 파일 40번, fd·소켓이 많을 때', () => {
	for (const d of distros) {
		const h = lsofHints(parseLsof(read(`${d}.lsof-nP.txt`)));
		const pid = answer(d).pid;
		assert.deepEqual(h.map((x) => `${x.level} ${x.title}`), ['warning 지웠는데 아직 열려 있는 파일 2개 (10.0 MiB): 디스크가 안 돌아옵니다', `error python3 (PID ${pid}): 같은 파일을 40번 열어 두었습니다 (/data/app.log)`], d);
		assert.match(h[0].body, new RegExp(`^/data/big\\.bin 8\\.0 MiB ← python3 \\(PID ${pid}\\) fd 43, /data/old\\.log 2\\.0 MiB ← python3 \\(PID ${pid}\\) fd 44\\. `), d);
		assert.deepEqual(lsofHints(parseLsof(read(`${d}.proc-fd.txt`))).map((x) => x.title), ['지웠는데 아직 열려 있는 파일 2개: 디스크가 안 돌아옵니다', '/proc/<pid>/fd 의 프로세스: 같은 파일을 40번 열어 두었습니다 (/data/app.log)'], d);
	}
	// 1GiB 넘게 붙잡으면 오류, 같은 파일 9번은 아님, fd 1000·4000, 소켓 500
	const base = read('debian-12.lsof-nP.txt');
	const at = (n) => lsofHints(parseLsof(base.replace(' 8388608 ', ` ${n} `)))[0].level;
	assert.deepEqual([at(2 ** 30 - (2 << 20)), at(2 ** 30 - (2 << 20) - 1)], ['error', 'warning']);
	// 같은 지운 파일을 fd 둘로: 하나로 세고 크기도 한 번
	const twice = base.replace(/^(.* 43r .*)$/m, '$1\n$1'.replace('43r', '43r'));
	assert.deepEqual(summarize(parseLsof(twice)).find((p) => p.cmd === 'python3').deleted.length, 2);
	assert.match(lsofHints(parseLsof(twice))[0].title, /^지웠는데 아직 열려 있는 파일 2개 \(10\.0 MiB\)/);
	const nine = base.split('\n').filter((l) => !/app\.log/.test(l) || / (3|4|5|6|7|8|9|10|11)w /.test(l)).join('\n');
	assert.equal(summarize(parseLsof(nine)).find((p) => p.cmd === 'python3').same[0][1], 9);
	assert.ok(!lsofHints(parseLsof(nine)).some((x) => /같은 파일/.test(x.title)));
	const head = base.split('\n')[0];
	const row = (fd, type, name) => `python3 3074 root ${String(fd).padStart(5)}u ${type.padStart(5)} 34695056      0t0      TCP ${name}`;
	const many = (n, type) => [head, ...Array.from({ length: n }, (_, i) => row(i + 100, type, `127.0.0.1:${i}->127.0.0.1:80 (ESTABLISHED)`))].join('\n');
	const t = (n) => lsofHints(parseLsof(many(n, 'IPv4'))).map((x) => `${x.level} ${x.title}`);
	assert.deepEqual(t(499), []);
	assert.deepEqual(t(500), ['info python3 (PID 3074): 소켓 500개']);
	assert.deepEqual(t(1000), ['warning python3 (PID 3074): 열린 fd 1,000개', 'info python3 (PID 3074): 소켓 1000개']);
	assert.equal(t(4000)[0], 'error python3 (PID 3074): 열린 fd 4,000개');
});

it('알아보기·홈 감지: lsof 다섯·/proc/<pid>/fd 는 열린 파일 탭 (ls -l 권한 풀이가 아님), 다른 ls -l 은 그대로', () => {
	for (const d of distros)
		for (const kind of ['lsof-p', 'lsof-nP', 'lsof-L1', 'lsof-all', 'proc-fd']) {
			const t = read(`${d}.${kind}.txt`);
			assert.ok(isLsof(t), `${d} ${kind}`);
			const top = detect(t)[0];
			assert.deepEqual([top.slug, top.target, top.score], ['server-tools', 'lsof', 93], `${d} ${kind}`);
		}
	const ls = 'total 8\n-rw-r--r-- 1 root root 12 Dec 25 09:36 a.txt\ndrwxr-xr-x 2 root root 64 Dec 25 09:36 dir\nlrwxrwxrwx 1 root root 5 Dec 25 09:36 l -> a.txt';
	assert.equal(isLsof(ls), false);
	assert.deepEqual([detect(ls)[0].slug, detect(ls)[0].target], ['server-tools', undefined]);
	assert.deepEqual(parseLsof('hello').fds, []);
});

it('큰 lsof (모든 프로세스 수만 줄) 도 줄 수에 비례: 3MB 가 1초 안 (프로세스마다 배열을 다시 만들면 제곱으로 느려진다)', () => {
	const b = read('debian-12.lsof-nP.txt').split('\n');
	const big = [b[0], ...Array.from({ length: 600 }, () => b.slice(1)).flat()].join('\n');
	assert.ok(big.length > 3e6);
	const t = performance.now();
	const s = summarize(parseLsof(big));
	lsofHints(parseLsof(big));
	assert.ok(performance.now() - t < 1000, `${performance.now() - t}ms`);
	assert.equal(s[0].fds, 64 * 600);
});

it('lsof 머리 줄이 잘려 NAME 칸이 없으면 그 표는 읽지 않는다 (예외 없이 빈 결과)', () => {
	const t = read('debian-12.lsof-nP.txt');
	const head = t.split('\n')[0];
	for (const n of [12, 20, head.indexOf('NAME')]) {
		const l = parseLsof([head.slice(0, n), ...t.split('\n').slice(1)].join('\n'));
		assert.equal(l.from, 'lsof');
		assert.deepEqual(l.fds, []);
		assert.deepEqual(summarize(l), []);
	}
	// 온전한 머리 줄이 뒤에 다시 나오면 거기부터 읽는다
	const again = parseLsof([head.slice(0, 20), 'python3 1 root cwd DIR', t].join('\n'));
	assert.equal(again.fds.length, parseLsof(t).fds.length);
});

