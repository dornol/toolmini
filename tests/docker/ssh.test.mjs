import { it, beforeAll, afterAll } from 'vitest';
// sshtunnel.ts·sshdconfig.ts 를 실제 OpenSSH 로 확인한다.
//  - 터널: 만든 ssh 명령·~/.ssh/config 로 -L(점프 호스트 경유)·-R·-D 를 열고 curl 로 지나가 본다. 풀이에 적은 동작
//    (-L 목적지는 서버가 이름을 풂, -R 은 GatewayPorts no 면 127.0.0.1 에만, 점프 호스트 AllowTcpForwarding no 면 실패)도 확인.
//  - 강화 조각: 만든 sshd_config.d 조각을 Ubuntu 24.04(OpenSSH 9.6)·Debian trixie(10.0) 기본 설정과 cloud-init 조각 옆에 넣어
//    sshd -t 통과, sshd -T 값이 sshdconfig.ts 의 계산과 같은지.
//  - 연결 로그(sshlog.ts): 그 자리에서 낸 ssh -vvv 의 터널 실패(목적지 거부·포워딩 꺼짐·내 PC 포트 사용 중)를 짚는지.
//  - 서버 로그(sshdlog.ts): Alpine(10.0)·Ubuntu 24.04(9.6) sshd -D -e 의 docker logs 에서 접속마다 거부 이유를 짚는지.
//  고정 자료(tests/fixtures/ssh/tunnel, tests/fixtures/sshd/log)와 달리 지금 받은 이미지의 OpenSSH 로 확인한다.
// 망: 클라이언트·bastion·app 은 front, app·web 은 back (클라이언트는 web 에 직접 못 감)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import * as T from '../../src/lib/sshtunnel.ts';
import * as D from '../../src/lib/sshdconfig.ts';
import * as S from '../../src/lib/sshlog.ts';
import * as L from '../../src/lib/sshdlog.ts';
import { detect } from '../../src/lib/detect.ts';

const P = 'toolmini-sshtest-';
const FRONT = `${P}front`,
	BACK = `${P}back`;
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-ssh-'));
const NAMES = ['bastion', 'bastion-nofwd', 'app', 'app-gw', 'web', 'log-alpine', 'log-u2404'].map((n) => P + n);
const sh = (args, opt = {}) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opt });
const build = (tag, dockerfile, ctx) => {
	if (ctx) fs.writeFileSync(path.join(ctx, 'Dockerfile'), dockerfile);
	execFileSync('docker', ['build', '-q', '-t', tag, ctx ?? '-'], { input: ctx ? undefined : dockerfile, stdio: ['pipe', 'ignore', 'inherit'] });
};

beforeAll(() => {
	execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'tunnel-test', '-f', path.join(W, 'id')]);
	fs.copyFileSync(path.join(W, 'id.pub'), path.join(W, 'authorized_keys'));
	build(`${P}sshd`, `FROM alpine:3.22
RUN apk add --no-cache openssh-server && ssh-keygen -A && adduser -D app && passwd -u app >/dev/null 2>&1 || true
COPY authorized_keys /home/app/.ssh/authorized_keys
RUN chown -R app:app /home/app/.ssh && chmod 700 /home/app/.ssh && chmod 600 /home/app/.ssh/authorized_keys
`, W);
	build(`${P}cli`, 'FROM alpine:3.22\nRUN apk add --no-cache openssh-client curl python3\n');
	for (const [tag, base, run] of [
		['toolmini-sshdfx-trixie', 'debian:trixie-slim', 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssh-server >/dev/null && mkdir -p /run/sshd'],
		['toolmini-sshdfx-u2404', 'ubuntu:24.04', 'apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssh-server >/dev/null && mkdir -p /run/sshd']
	])
		build(tag, `FROM ${base}\nRUN ${run}\n`);
	cleanup();
	sh(['network', 'create', FRONT]);
	sh(['network', 'create', BACK]);
	const sshd = (name, net, alias, ...o) => sh(['run', '-d', '--name', P + name, '--network', net, '--network-alias', alias, `${P}sshd`, '/usr/sbin/sshd', '-D', '-e', '-o', 'PerSourcePenalties=no', ...o]);
	sshd('bastion', FRONT, 'bastion', '-o', 'AllowTcpForwarding=yes');
	sshd('bastion-nofwd', FRONT, 'bastion-nofwd'); // Alpine 기본: AllowTcpForwarding no
	sshd('app', FRONT, 'app', '-o', 'AllowTcpForwarding=yes');
	sshd('app-gw', FRONT, 'app-gw', '-o', 'AllowTcpForwarding=yes', '-o', 'GatewayPorts=clientspecified');
	sh(['network', 'connect', '--alias', 'app', BACK, P + 'app']);
	sh(['run', '-d', '--name', P + 'web', '--network', BACK, '--network-alias', 'web.internal', 'nginx:alpine']);
	fs.writeFileSync(path.join(W, 'config'), 'Host *\n    StrictHostKeyChecking no\n    UserKnownHostsFile /dev/null\n    IdentityFile /root/.ssh/id\n    LogLevel ERROR\n');
	execFileSync('sleep', ['1']);
}, 900000);
function cleanup() {
	spawnSync('docker', ['rm', '-f', ...NAMES]);
	spawnSync('docker', ['network', 'rm', FRONT, BACK]);
}
afterAll(() => {
	cleanup();
	fs.rmSync(W, { recursive: true, force: true });
});

/** 클라이언트 컨테이너에서 셸 스크립트. 만든 명령의 줄 이음(\)도 그대로 셸에 넘긴다 */
const client = (script) => {
	const r = spawnSync('docker', ['run', '--rm', '--network', FRONT, '-v', `${W}:/w:ro`, `${P}cli`, 'sh', '-c', `mkdir -p /root/.ssh && cp /w/id /root/.ssh/id && chmod 600 /root/.ssh/id && cp /w/config /root/.ssh/config\n${script}`], { encoding: 'utf8', timeout: 120000 });
	return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') };
};
const clientCfg = (script, cfg) => client(`cat >> /root/.ssh/config <<'EOF'\n${cfg}EOF\n${script}`);
const t = (name, fn) => it(name, fn, 300000);
const base = { ...T.EMPTY, user: 'app', background: true };

t('-L 점프 호스트 경유: 클라이언트가 못 가는 web.internal 을 app 이 접속', () => {
	const tun = { ...base, host: 'app', jumps: ['app@bastion'], forwards: [{ kind: 'L', bind: '', port: '18080', host: 'web.internal', hostPort: '80' }] };
	assert.deepEqual(T.lintTunnel(tun), []);
	const cmd = T.buildCommand(tun);
	const r = client(`curl -s -m 3 http://web.internal/ >/dev/null 2>&1 && echo DIRECT-OK || echo DIRECT-FAIL\n${cmd}\ncurl -s http://127.0.0.1:18080/ | grep -o 'Welcome to nginx'\nnetstat -ltn | grep 18080`);
	assert.match(r.out, /DIRECT-FAIL/, r.out);
	assert.match(r.out, /Welcome to nginx/, `${cmd}\n${r.out}`);
	// 풀이대로 내 PC 의 127.0.0.1 에서만 기다림
	assert.match(r.out, /127\.0\.0\.1:18080/);
	assert.doesNotMatch(r.out, /0\.0\.0\.0:18080/);
	const e = T.explain(tun, tun.forwards[0]);
	assert.equal(e.nodes.find((n) => n.listen).sub, '127.0.0.1:18080 에서 ssh 가 기다림');
});

t('~/.ssh/config 블록으로 같은 터널 (ssh -f -N 이름)', () => {
	const tun = { ...base, host: 'app', jumps: ['app@bastion'], alias: 'web-tunnel', forwards: [{ kind: 'L', bind: '', port: '18081', host: 'web.internal', hostPort: '80' }] };
	const r = clientCfg(`ssh -f ${T.configUsage(tun).replace(/^ssh /, '')}\ncurl -s http://127.0.0.1:18081/ | grep -o 'Welcome to nginx'`, T.buildConfig(tun));
	assert.match(r.out, /Welcome to nginx/, T.buildConfig(tun) + r.out);
	// 셸 명령을 그대로 읽어 다시 만든 것도 같다
	assert.equal(T.buildCommand(T.parseCommand(T.buildCommand(tun)).t), T.buildCommand({ ...tun, alias: 'tunnel' }));
});

t('-L localhost 는 서버 자신, -g 면 모든 주소', () => {
	const tun = { ...base, host: 'app', gateway: true, forwards: [{ kind: 'L', bind: '', port: '2222', host: 'localhost', hostPort: '22' }] };
	const r = client(`${T.buildCommand(tun)}\nnetstat -ltn | grep ':2222 '\nssh -p 2222 app@127.0.0.1 hostname`);
	assert.match(r.out, /0\.0\.0\.0:2222/, r.out);
	// app 서버의 sshd 에 닿았다 (컨테이너 이름이 아닌 호스트 이름이라 ID 앞부분)
	const appId = sh(['inspect', '-f', '{{.Config.Hostname}}', P + 'app']).trim();
	assert.match(r.out, new RegExp(appId), r.out);
});

t('-R: GatewayPorts no 면 0.0.0.0 을 적어도 127.0.0.1, clientspecified 면 0.0.0.0', () => {
	const run = (host, bind, port) => {
		const tun = { ...base, host, forwards: [{ kind: 'R', bind, port, host: 'localhost', hostPort: '3000' }] };
		const r = client(`cd /tmp && echo from-client > index.html && (python3 -m http.server 3000 >/dev/null 2>&1 &) && sleep 1\n${T.buildCommand(tun)}\nsleep 1\nssh app@${host} "netstat -ltn | grep :${port}; wget -qO- http://127.0.0.1:${port}/index.html"`);
		return { r, e: T.explain(tun, tun.forwards[0]) };
	};
	let { r, e } = run('app', '', '18090');
	assert.match(r.out, /127\.0\.0\.1:18090/, r.out);
	assert.match(r.out, /from-client/, r.out);
	assert.equal(e.nodes.find((n) => n.listen).sub, '127.0.0.1:18090 에서 sshd 가 기다림');
	({ r, e } = run('app', '0.0.0.0', '18091'));
	assert.match(r.out, /127\.0\.0\.1:18091/, r.out);
	assert.doesNotMatch(r.out, /0\.0\.0\.0:18091/);
	assert.ok(e.notes.some((n) => /GatewayPorts 가 no\(기본\)면/.test(n.text)));
	({ r } = run('app-gw', '0.0.0.0', '18092'));
	assert.match(r.out, /0\.0\.0\.0:18092/, r.out);
});

t('-D: SOCKS5 로 서버가 대신 접속 (socks5-hostname)', () => {
	const tun = { ...base, host: 'app', forwards: [{ kind: 'D', bind: '', port: '1080', host: '', hostPort: '' }] };
	const e = T.explain(tun, tun.forwards[0]);
	const r = client(`${T.buildCommand(tun)}\n${e.use.replace(/#.*$/, '').replace('http://내부주소/', 'http://web.internal/')} | grep -o 'Welcome to nginx'`);
	assert.match(r.out, /Welcome to nginx/, r.out);
});

t('실패: 점프 호스트 AllowTcpForwarding no, -f 만 있고 -N 없음', () => {
	const tun = { ...base, host: 'app', jumps: ['app@bastion-nofwd'], forwards: [{ kind: 'L', bind: '', port: '18083', host: 'web.internal', hostPort: '80' }] };
	const r = client(T.buildCommand(tun));
	assert.notEqual(r.code, 0);
	assert.match(r.out, /administratively prohibited|stdio forwarding failed/, r.out);
	// Alpine 기본 설정을 읽으면 그렇게 짚는다
	const alpine = sh(['run', '--rm', `${P}sshd`, 'cat', '/etc/ssh/sshd_config']);
	assert.ok(D.lint(D.flatten(D.splitFiles(alpine)), { user: 'app', groups: ['app'], addr: '203.0.113.10' }).some((l) => /TCP 포워딩 꺼짐/.test(l.title)));
	const bad = { ...base, host: 'app', noShell: false, forwards: [{ kind: 'L', bind: '', port: '18084', host: 'web.internal', hostPort: '80' }] };
	assert.ok(T.lintTunnel(bad).some((n) => /Cannot fork into background/.test(n.text)));
	assert.match(client(T.buildCommand(bad)).out, /Cannot fork into background without a command to execute/);
});

t('강화 조각: 9.6·10.0 에서 sshd -t 통과, sshd -T 가 계산과 같음 (cloud-init 조각을 이김)', () => {
	const B = D.HARDEN_DEFAULTS;
	const combos = {
		default: B,
		lan: { ...B, password: 'lan', sftpGroup: 'sftponly', allowGroups: 'ops', port: 2222, tcpForwarding: 'yes', gatewayPorts: 'clientspecified', agentForwarding: true },
		keep: { ...B, rootLogin: 'prohibit-password', password: 'keep', crypto: false, clientAlive: 0, maxAuthTries: 0, loginGraceTime: 0, tcpForwarding: 'no' }
	};
	const KEYS = ['port', 'permitrootlogin', 'passwordauthentication', 'kbdinteractiveauthentication', 'maxauthtries', 'logingracetime', 'clientaliveinterval', 'clientalivecountmax', 'allowtcpforwarding', 'gatewayports', 'allowagentforwarding', 'x11forwarding', 'forcecommand', 'chrootdirectory', 'allowgroups', 'permittty'];
	const conns = ['deploy@203.0.113.10', 'deploy@192.168.1.5', 'sam@203.0.113.10', 'root@203.0.113.10'];
	const GROUPS = { deploy: ['deploy', 'ops'], sam: ['sam', 'sftponly'], root: ['root'] };
	for (const img of ['u2404', 'trixie']) {
		const mainText = sh(['run', '--rm', `toolmini-sshdfx-${img}`, 'cat', '/etc/ssh/sshd_config']);
		for (const [name, o] of Object.entries(combos)) {
			const conf = D.buildHardening(o);
			const dir = path.join(W, `h-${img}-${name}`);
			fs.mkdirSync(dir, { recursive: true });
			fs.writeFileSync(path.join(dir, o.fileName), conf);
			fs.writeFileSync(path.join(dir, '50-cloud-init.conf'), 'PasswordAuthentication yes\n');
			const script = `ssh-keygen -A >/dev/null; groupadd ops; groupadd sftponly; useradd -G ops deploy; useradd -G sftponly sam; cp /d/* /etc/ssh/sshd_config.d/; sshd -t 2>&1 && echo SSHD-T-OK; for c in ${conns.join(' ')}; do echo "== $c"; sshd -T -C user=\${c%@*},host=client.example.test,addr=\${c#*@}; done`;
			const out = sh(['run', '--rm', '-v', `${dir}:/d:ro`, `toolmini-sshdfx-${img}`, 'sh', '-c', script]);
			assert.match(out, /^SSHD-T-OK$/m, `${img}/${name}\n${conf}\n${out.slice(0, 500)}`);
			const files = [{ path: D.MAIN, text: mainText }, { path: '/etc/ssh/sshd_config.d/50-cloud-init.conf', text: 'PasswordAuthentication yes\n' }, { path: `/etc/ssh/sshd_config.d/${o.fileName}`, text: conf }];
			const flat = D.flatten(files);
			for (const block of out.split(/^== /m).slice(1)) {
				const [head, ...ls] = block.split('\n');
				const want = new Map();
				for (const l of ls) {
					const i = l.indexOf(' ');
					if (i > 0) want.set(l.slice(0, i), want.has(l.slice(0, i)) ? want.get(l.slice(0, i)) + ' ' + l.slice(i + 1) : l.slice(i + 1));
				}
				const [user, addr] = head.trim().split('@');
				const r = D.resolve(flat, { user, groups: GROUPS[user], addr });
				for (const k of KEYS) {
					const got = D.effective(r, k);
					if (got === undefined || !want.has(k)) continue;
					if (!r.values.has(k) && /^(usepam|x11forwarding|kbdinteractiveauthentication)$/.test(k)) continue;
					assert.equal(D.normalize(k, got), want.get(k), `${img}/${name} ${head.trim()} ${k}`);
				}
				if (o.crypto) {
					assert.doesNotMatch(want.get('ciphers'), /cbc/);
					assert.doesNotMatch(want.get('macs'), /sha1|md5|umac-64/, want.get('macs'));
					assert.doesNotMatch(want.get('kexalgorithms'), /sha1/);
				}
			}
		}
	}
});

/** 터널 ssh -vvv 를 뒤에서 띄우고, 할 일을 한 뒤 끝낸 출력 (첫 줄은 명령) */
const tunnelLog = (args, after = '', pre = '') => {
	const r = client(`${pre}\nssh ${args} > /tmp/log 2>&1 &\npid=$!\nsleep 2\n{ ${after || ':'} ; } >/dev/null 2>&1\nsleep 1\nkill $pid 2>/dev/null; wait $pid 2>/dev/null\ncat /tmp/log`);
	return S.analyze(`$ ssh ${args}\n${r.out}`);
};
const CURL = 'curl -s -m 3 -o /dev/null http://127.0.0.1:18085/';

t('연결 로그: 터널 실패를 세션 실패와 나눠 원인별로 짚음', () => {
	// 목적지 포트가 닫힘: 서버가 접속했지만 거부
	let a = tunnelLog('-vvv -N -L 18085:web.internal:81 app@app', CURL);
	assert.equal(a.outcome, 'success');
	assert.equal(a.forwards[0].status, 'ok');
	let e = a.findings.filter((f) => f.level === 'error');
	assert.equal(e.length, 1, a.findings.map((f) => f.title).join(' / '));
	assert.match(e[0].title, /app 가 web\.internal:81 에 접속했지만 거부됨/);
	// 서버 포워딩 꺼짐 (Alpine 기본): administratively prohibited, sshd_config 탭으로
	a = tunnelLog('-vvv -N -L 18085:web.internal:80 app@bastion-nofwd', CURL);
	e = a.findings.filter((f) => f.level === 'error');
	assert.match(e[0].title, /서버가 포워딩을 거부 \(administratively prohibited\)/);
	assert.equal(e[0].tab, 'sshd');
	// 내 PC 의 127.0.0.1:18085 를 다른 프로그램이 씀: ::1 에서만 열림
	a = tunnelLog('-vvv -N -o ExitOnForwardFailure=yes -L 18085:web.internal:80 app@app', '', '(cd /tmp && python3 -m http.server 18085 --bind 127.0.0.1 >/dev/null 2>&1 &)\nsleep 1');
	assert.equal(a.outcome, 'success');
	assert.equal(a.forwards[0].status, 'partial');
	assert.match(a.findings.find((f) => f.level === 'warning').title, /127\.0\.0\.1 주소는 이미 사용 중이라 ::1 에서만 열림/);
});

t('서버 로그: Alpine 10.0·Ubuntu 9.6 의 sshd -D -e 출력에서 거부 이유', () => {
	const setup = `ssh-keygen -A >/dev/null; mkdir -p /run/sshd
for u in app lax bob; do id $u >/dev/null 2>&1 || useradd -m -s /bin/sh $u 2>/dev/null || adduser -D -s /bin/sh $u; echo "$u:Pw-$u-9x" | chpasswd; mkdir -p /home/$u/.ssh; cp /w/authorized_keys /home/$u/.ssh/; chown -R $u /home/$u; chmod 700 /home/$u/.ssh; chmod 600 /home/$u/.ssh/authorized_keys; done
chmod 777 /home/lax
sed -i 's/^session\s*required\s*pam_loginuid.so/session optional pam_loginuid.so/' /etc/pam.d/sshd 2>/dev/null || true`;
	for (const [img, tag] of [['alpine', `${P}sshd`], ['u2404', 'toolmini-sshdfx-u2404']]) {
		const name = `log-${img}`;
		sh(['run', '-d', '--name', P + name, '--network', FRONT, '--network-alias', name, '-v', `${W}:/w:ro`, tag, 'sh', '-c', `${setup}\nexec /usr/sbin/sshd -D -e ${img === 'alpine' ? '-o PerSourcePenalties=no ' : ''}-o DenyUsers=bob -o KexAlgorithms=curve25519-sha256`]);
		spawnSync('sleep', ['3']);
		client(['ssh -o BatchMode=yes app@NAME true', 'ssh -o BatchMode=yes lax@NAME true', 'ssh -o BatchMode=yes bob@NAME true', 'ssh -o BatchMode=yes admin@NAME true', 'ssh -o BatchMode=yes -o KexAlgorithms=diffie-hellman-group14-sha256 app@NAME true'].map((c) => c.replace('NAME', name)).join('\n'));
		spawnSync('sleep', ['1']);
		const r = spawnSync('docker', ['logs', P + name], { encoding: 'utf8' });
		const log = r.stdout + r.stderr;
		assert.ok(L.isSshdLog(log), `${img}\n${log}`);
		assert.deepEqual([detect(log)[0].slug, detect(log)[0].target], ['ssh', 'slog'], img);
		const a = L.analyze(log);
		const titles = a.findings.map((f) => f.title).join(' / ');
		assert.equal(a.format, 'raw', img);
		assert.equal(a.conns.filter((c) => c.result === 'ok').length, 1, `${img}: ${titles}\n${log}`);
		assert.equal(a.conns.find((c) => c.result === 'ok').user, 'app');
		for (const re of [/^lax: 디렉터리 \/home\/lax 의 권한 때문에 키 인증 거부/, /^bob: 로그인 막힘 — DenyUsers 에 들어 있음/, /서버에 없는 계정으로 접속 시도: admin/, /알고리즘 불일치: 키 교환\(KexAlgorithms\)/]) assert.ok(a.findings.some((f) => re.test(f.title)), `${img} ${re}\n${titles}\n${log}`);
	}
});
