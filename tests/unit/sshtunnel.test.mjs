import { it } from 'vitest';
// sshtunnel.ts 단위 테스트: 명령 읽기·만들기가 서로 맞는지, 포워딩 풀이·점검. 실제 동작은 tests/docker/ssh.test.mjs 가 sshd 로 확인한다.
import assert from 'node:assert/strict';
import * as T from '../../src/lib/sshtunnel.ts';

const P = (c) => T.parseCommand(c).t;

it('명령 읽기: 붙여 쓴 깃발·-o 두 형식·ssh:// ·-J 여럿·IPv6·unix 소켓·autossh', () => {
	let t = P('$ ssh -fNL 15432:db.internal:5432 -p 2222 -i ~/.ssh/k ops@bastion.example.com');
	assert.deepEqual([t.background, t.noShell, t.port, t.identity, t.user, t.host], [true, true, '2222', '~/.ssh/k', 'ops', 'bastion.example.com']);
	assert.deepEqual(t.forwards, [{ kind: 'L', bind: '', port: '15432', host: 'db.internal', hostPort: '5432' }]);
	t = P('ssh -N -J ops@b1:2222,b2 -L 127.0.0.1:8080:localhost:80 -R 0.0.0.0:9000:localhost:3000 -D 1080 -o ExitOnForwardFailure=yes -o "ServerAliveInterval 15" -o LocalForward="16379 redis:6379" app');
	assert.deepEqual(t.jumps, ['ops@b1:2222', 'b2']);
	assert.deepEqual(t.forwards.map(T.forwardSpec), ['127.0.0.1:8080:localhost:80', '0.0.0.0:9000:localhost:3000', '1080', '16379:redis:6379']);
	assert.deepEqual([t.exitOnFailure, t.keepAlive, t.host, t.user], [true, 15, 'app', '']);
	t = P('ssh -L [::1]:8080:[fd00::5]:80 -L 2375:/var/run/docker.sock -R 1080 ssh://deploy@[2001:db8::1]:2200');
	assert.deepEqual(t.forwards.map((f) => [f.bind, f.port, f.host, f.hostPort]), [['::1', '8080', 'fd00::5', '80'], ['', '2375', '/var/run/docker.sock', ''], ['', '1080', '', '']]);
	assert.deepEqual([t.user, t.host, t.port], ['deploy', '2001:db8::1', '2200']);
	assert.equal(T.forwardSpec(t.forwards[0]), '[::1]:8080:[fd00::5]:80');
	const a = T.parseCommand('autossh -M 0 -f -N -L 8080:localhost:80 \\\n  -o ServerAliveInterval=30 web');
	assert.deepEqual([a.t.host, a.t.forwards.length, a.t.background, a.t.noShell], ['web', 1, false, true]);
	assert.ok(a.notes.some((n) => /autossh/.test(n)));
	assert.equal(T.parseCommand('ls -al'), null);
	assert.equal(P('ssh -L 8080:localhost:80 host sleep 60').command, 'sleep 60');
});

it('만들기 → 다시 읽기가 같은 값 (명령·autossh)', () => {
	for (const p of T.PRESETS) {
		const t = { ...T.EMPTY, ...p.t, background: true };
		const back = P(T.buildCommand(t));
		for (const k of ['user', 'host', 'port', 'jumps', 'forwards', 'noShell', 'background', 'exitOnFailure', 'keepAlive']) assert.deepEqual(back[k], t[k], `${p.id} ${k}`);
		const au = P(T.buildAutossh(t));
		assert.deepEqual(au.forwards, t.forwards, p.id);
	}
	const t = { ...T.EMPTY, host: 'h', forwards: [{ kind: 'L', bind: '*', port: '8080', host: 'web', hostPort: '80' }] };
	// zsh 에서 * 가 glob 으로 풀리지 않게 따옴표
	assert.match(T.buildCommand(t), /-L '\*:8080:web:80'/);
	const long = T.buildCommand({ ...T.EMPTY, ...T.PRESETS[2].t, background: true });
	assert.match(long, /^ssh -f -N \\\n {2}-J /);
});

it('config 블록과 systemd 서비스', () => {
	const t = { ...T.EMPTY, ...T.PRESETS[2].t, identity: '~/.ssh/deploy' };
	const c = T.buildConfig(t);
	assert.equal(c, 'Host redis-tunnel\n    HostName app1.internal\n    User deploy\n    IdentityFile ~/.ssh/deploy\n    IdentitiesOnly yes\n    ProxyJump ops@bastion.example.com:2222\n    LocalForward 16379 redis.internal:6379\n    ExitOnForwardFailure yes\n    ServerAliveInterval 30\n    ServerAliveCountMax 3\n');
	assert.equal(T.configUsage(t), 'ssh -N redis-tunnel');
	const s = T.buildSystemd(t);
	assert.match(s.unit, /^ExecStart=\/usr\/bin\/ssh -N -i %h\/.ssh\/deploy -J ops@bastion.example.com:2222 -L 16379:redis.internal:6379 -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o BatchMode=yes deploy@app1.internal$/m);
	assert.doesNotMatch(s.unit, / -f /);
	assert.match(s.cmds, /enable --now ssh-tunnel-redis-tunnel/);
});

it('풀이: 누가 어디서 기다리고 누가 목적지에 접속하는지, 서버 조건', () => {
	const t = { ...T.EMPTY, ...T.PRESETS[2].t };
	const e = T.explain(t, t.forwards[0]);
	assert.deepEqual(e.nodes.map((n) => n.role), ['app', 'client', 'jump', 'server', 'dest']);
	assert.equal(e.nodes.find((n) => n.listen).sub, '127.0.0.1:16379 에서 ssh 가 기다림');
	assert.equal(e.links.length, e.nodes.length - 1);
	assert.match(e.summary, /app1\.internal 가 redis\.internal:6379 에 접속/);
	assert.match(e.use, /redis-cli -h 127\.0\.0\.1 -p 16379/);
	assert.ok(e.server.some((s) => /AllowTcpForwarding yes 또는 local/.test(s)));
	// localhost 는 서버 기준
	const adm = { ...T.EMPTY, ...T.PRESETS[1].t };
	assert.ok(T.explain(adm, adm.forwards[0]).notes.some((n) => /내 PC 가 아니라 app\.example\.com 기준/.test(n.text)));
	// -R: 서버의 127.0.0.1 에만, 0.0.0.0 을 적으면 GatewayPorts 경고
	const r = { ...T.EMPTY, ...T.PRESETS[3].t };
	const er = T.explain(r, r.forwards[0]);
	assert.equal(er.nodes.find((n) => n.listen).sub, '127.0.0.1:8080 에서 sshd 가 기다림');
	assert.deepEqual(er.nodes.map((n) => n.role), ['app', 'server', 'client', 'dest']);
	const r2 = { ...r, forwards: [{ ...r.forwards[0], bind: '0.0.0.0' }] };
	const er2 = T.explain(r2, r2.forwards[0]);
	assert.ok(er2.notes.some((n) => n.level === 'warning' && /GatewayPorts/.test(n.text)));
	assert.ok(er2.server.some((s) => /GatewayPorts clientspecified/.test(s)));
	// -L 에 -g 나 0.0.0.0
	const g = { ...adm, gateway: true };
	assert.ok(T.explain(g, g.forwards[0]).notes.some((n) => n.level === 'warning' && /모든 네트워크 주소/.test(n.text)));
	// -D
	const d = { ...T.EMPTY, ...T.PRESETS[4].t };
	assert.match(T.explain(d, d.forwards[0]).use, /--socks5-hostname 127\.0\.0\.1:1080/);
	// 같은 포트, 1024 미만
	const low = { ...T.EMPTY, host: 'h', forwards: [{ kind: 'L', bind: '', port: '5432', host: 'db', hostPort: '5432' }, { kind: 'L', bind: '', port: '80', host: 'web', hostPort: '80' }] };
	const notes = low.forwards.flatMap((f) => T.explain(low, f).notes.map((n) => n.text)).join('|');
	assert.match(notes, /Address already in use/);
	assert.match(notes, /1024 미만/);
});

it('명령 점검', () => {
	const txt = (t) => T.lintTunnel(t).map((n) => `${n.level}:${n.text}`).join('|');
	assert.match(txt({ ...T.EMPTY, host: 'h', noShell: false, background: true, forwards: [{ kind: 'L', bind: '', port: '1', host: 'a', hostPort: '1' }] }), /error:-f 만 있고/);
	assert.match(txt({ ...T.EMPTY, host: 'h', background: true, exitOnFailure: false, forwards: [{ kind: 'L', bind: '', port: '1', host: 'a', hostPort: '1' }] }), /warning:.*ExitOnForwardFailure/);
	assert.match(txt({ ...T.EMPTY, host: 'h', forwards: [{ kind: 'L', bind: '', port: '8080', host: 'a', hostPort: '' }, { kind: 'D', bind: '', port: '8080', host: '', hostPort: '' }] }), /목적지 포트가 없습니다.*8080번을 두 번/);
	assert.equal(txt({ ...T.EMPTY, ...T.PRESETS[0].t }), '');
});
