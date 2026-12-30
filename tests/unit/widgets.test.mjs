import { it } from 'vitest';
// 큰 입력칸(BigText)과 이모지 격자를 Chromium·Firefox·WebKit 에서 실제 키보드 붙여 넣기·끌어 놓기·화살표로 (tests/fixtures/widgets/make.sh, Docker 시험 widgets)
import assert from 'node:assert/strict';
import * as KT from '../../src/lib/keytooltext.ts';
import * as JS from '../../src/lib/jstat.ts';
import * as HI from '../../src/lib/heapinfo.ts';
import * as LM from '../../src/lib/linuxmem.ts';
import * as LD from '../../src/lib/linuxdisk.ts';
import * as UL from '../../src/lib/ulimit.ts';
import * as NM from '../../src/lib/nmt.ts';
import * as VS from '../../src/lib/vmstat.ts';
import * as TP from '../../src/lib/top.ts';
import * as IO from '../../src/lib/iostat.ts';
import * as SOC from '../../src/lib/sockets.ts';
import * as OOM from '../../src/lib/oomkill.ts';
import * as SVC from '../../src/lib/systemctl.ts';
import * as DPS from '../../src/lib/dockerps.ts';
import * as LS from '../../src/lib/lsof.ts';
import * as TS from '../../src/lib/tcpstat.ts';
import * as SC from '../../src/lib/sysctl.ts';
import * as CG from '../../src/lib/cgroup.ts';
import * as PST from '../../src/lib/procstatus.ts';
import * as NGE from '../../src/lib/nginxerr.ts';
import * as NG from '../../src/lib/nginx.ts';
import * as AP from '../../src/lib/apache.ts';
import * as TR from '../../src/lib/traefik.ts';
import * as CD from '../../src/lib/caddy.ts';
import * as HP from '../../src/lib/haproxy.ts';
import * as EV from '../../src/lib/envoy.ts';
import * as V from '../../src/lib/vuln.ts';
import fs from 'node:fs';
import crypto from 'node:crypto';
import * as SK from '../../src/lib/sshkey.ts';
import * as JWT from '../../src/lib/jwt.ts';
import { SAMPLE_JSON as JQ_SAMPLE } from '../../src/lib/jqrun.ts';

const BIG_LEN = 168898; // page.mjs 의 1만 2천 줄 XML
const SUMMARY = '큰 입력 · 164.9KB · 12,002줄';
const read = (b) => JSON.parse(fs.readFileSync(`tests/fixtures/widgets/widgets-${b}.json`, 'utf8'));
const hidden = (start, len = BIG_LEN, end = '"/>\n</r>') => ({ len, start, end, textarea: false, summary: SUMMARY });

for (const b of ['chromium', 'firefox', 'webkit'])
	it(`${b}: 큰 입력칸 붙여 넣기·끌어 놓기·비우기·고치기, 이모지 격자 키`, () => {
		const o = read(b);
		assert.equal(o.failedAt, undefined, `${o.failedAt}: ${o.failure}`);
		assert.deepEqual(o.errors, []);
		// 실제 Ctrl+V (isTrusted). 작은 글은 막지 않아 브라우저가 커서 자리에 넣는다
		assert.deepEqual(o.smallPaste, { prevented: false, trusted: true });
		assert.equal(o.smallPasteValue, '<a/><b/>');
		// 큰 글은 막고 고른 곳(4~5)만 바꾼다: 앞 HEAD·뒤 TAIL 은 남음, 입력칸은 감추고 요약
		assert.deepEqual(o.bigPaste, { prevented: true, trusted: true });
		assert.equal(o.splicedRight, true);
		assert.deepEqual(o.splice, hidden('HEAD<r>\n<i n', BIG_LEN + 8, '</r>TAIL'));
		assert.equal(o.pasteFast, true);
		// 요약 칸에 초점을 두고 붙여 넣기 → 통째로 바뀜 (Firefox 는 문서에서 받아야 했다)
		assert.equal(o.summaryFocusable, true);
		assert.deepEqual(o.summaryPaste0, { prevented: true, trusted: true });
		assert.deepEqual(o.summaryPaste, hidden('<r>\n<i n="0"'));
		assert.equal(o.summaryPasteStats, '잘 짜인 XML · 요소 12001개');
		assert.deepEqual(o.cleared, { len: 0, start: '', end: '', textarea: true, summary: null });
		// 파일 끌기만 dragover 를 막아 놓을 수 있게, 글자 끌기는 브라우저에 맡김. 입력칸·요약 칸 어디에 놓아도 파일 내용으로
		assert.deepEqual([o.dragoverFiles, o.dragoverText, o.dropPrevented, o.summaryDropPrevented], [true, false, true, true]);
		assert.deepEqual(o.dropped, hidden('<f>\n<i n="0"', BIG_LEN, '"/>\n</f>'));
		assert.deepEqual(o.summaryDropped, hidden('<r>\n<i n="0"'));
		// 고치기 → 입력칸에 보임, 작아지면 풀리고 다시 커지면 다시 요약
		assert.deepEqual(o.forced, { ...hidden('<r>\n<i n="0"'), textarea: true, summary: null });
		assert.deepEqual(o.shrunk, { len: 8, start: '<small/>', end: '<small/>', textarea: true, summary: null });
		assert.deepEqual(o.bigAgain, hidden('<r>\n<i n="0"'));
		// /diff (onvalue 로 받는 쪽): 왼쪽 전체를 골라 붙여 넣기 → 요약, 오른쪽과 한 줄 차이
		assert.deepEqual(o.diffPaste, { prevented: true, trusted: true });
		assert.deepEqual(o.diffLeft, hidden('<r>\n<i n="0"'));
		assert.equal(o.diffStat, '+1');
		// 이모지 격자: Tab 은 한 곳, → ← ↓ ↑ 는 한 칸·한 줄, End·Home, 끝에서는 멈춤, 나갔다 들어오면 마지막 자리, Enter 로 고름
		// 처음에는 앞 240개만 그린다 (2천 개를 한 번에 그리면 느린 CI 의 Firefox 에서 글자 칠 때 5초를 넘겼다)
		assert.equal(o.emojiTotal, 240);
		// 2만 글자 넘는 문서: 50ms 뒤엔 아직 예전 미리보기, 0.6초 뒤엔 새 글. 짧은 글은 바로. 저장은 늘 마지막 글
		assert.deepEqual(o.mdDelay, { chars: o.mdDelay.chars, shortNow: true, longNow: false, longLater: true, beforeSave: false, saved: { last: true, stale: false } });
		assert.ok(o.mdDelay.chars > 20000);
		// /jvm-flags 컨테이너 힙: 예시(docker run --memory=768m --cpus=1 + -Xmx1g)는 한도를 칸에 채우고 「힙 밖에 남는 메모리 없음」,
		// 128MB 에서 MaxRAMPercentage=75 는 듣지 않고 64MB (실제 JVM 과 같음, tests/fixtures/jvmflags/mem.json), 칸에 2Gi 를 치면 1,536MB·G1,
		// K8s limits(4Gi · 500m)는 4096m · 0.5
		const h = o.jvmMem;
		assert.deepEqual(h.sample, ['768m', '1']);
		assert.match(h.sampleHeap, /최대 힙 1,024MB -Xmx · 메모리의 133% .*힙 밖에 남는 메모리 없음 .*GC ZGC 옵션으로 고름/);
		assert.equal(h.small[0], '128m');
		assert.match(h.small[1], /최대 힙 64MB 메모리 × MinRAMPercentage .*GC Serial JVM 이 고름 \(서버급 아님\)/);
		assert.equal(h.small[2], true);
		assert.match(h.typed, /최대 힙 1,536MB 메모리 × MaxRAMPercentage · 메모리의 75% 처음 힙 32MB .*512MB .*GC G1 JVM 이 고름 \(서버급\)/);
		// 예산: 힙 1536 + G1 자료 71 (JDK 21 에서 잰 1g·2g 사이) + 메타스페이스 128 + 코드 캐시 240 + 스택 200 × 1MB = 2175MB > 2048MB → OOMKilled 알림,
		// 스레드 50 · 메타스페이스 100 으로 고치면 1997MB
		assert.deepEqual(h.budget, ['합 (다이렉트 버퍼 빼고) 2,175MB 메모리 2,048MB 의 106%', true]);
		assert.equal(h.budget2, '합 (다이렉트 버퍼 빼고) 1,997MB 메모리 2,048MB 의 98%');
		assert.deepEqual(h.k8s.slice(0, 2), ['4096m', '0.5']);
		// /jvm-flags 의 링크 → /docker?tab=jvm 이 JVM 메모리 탭으로 열리고, 탭을 바꾸면 주소도 (첫 탭이면 ?tab= 없음)
		// ?tab= (url-tab.svelte.ts) 를 쓰는 27쪽 (탭 변수가 mode·kind 인 bytes·hash·base64·uuid 포함): 두째 탭으로 열리고, 처음 탭을 누르면 주소에서 빠진다
		assert.equal(Object.keys(o.urlTabs).length, 28);
		for (const [slug, v] of Object.entries(o.urlTabs)) assert.deepEqual(v, { differs: true, back: '' }, slug);
		assert.deepEqual(o.keypairLegacy, { selected: '양자내성 (PQC)', search: '?tab=pq', redirect: { selected: '양자내성 (PQC)', search: '?tab=pq' } });
		// /jwt 암호 걸린 개인 키 (OpenSSL scrypt P-256): 비밀번호 칸이 나오고, 틀리면 알리고, 맞으면 ES256 토큰
		// /jwt 서명 탭의 OpenSSH 키: 비밀번호를 넣기 전엔 안내, 넣으면 EdDSA 토큰. 그 토큰을 ssh-keygen 이 만든 .pub 의 공개 키로 검증
		assert.equal(o.jwtOpenSsh.noPw, '암호 걸린 개인 키입니다: 키 비밀번호를 넣으세요');
		// 디코드 탭 검증 칸에 .pub 한 줄: 짝인 키는 일치, RSA .pub 는 EdDSA 토큰에 맞지 않는 키라고 알림
		assert.deepEqual([o.jwtOpenSsh.verifyPub, o.jwtOpenSsh.verifyOther], ['✓ 서명 일치', 'EdDSA는 Ed25519·Ed448 공개 키로 검증합니다']);
		{
			const pubB64 = fs.readFileSync(new URL('../fixtures/sshenc/ed25519-chacha20-poly1305.pub', import.meta.url), 'utf8').split(' ')[1];
			const x = Buffer.from(pubB64, 'base64').subarray(-32).toString('base64url');
			const k = JWT.parseKey(JSON.stringify({ kty: 'OKP', crv: 'Ed25519', x })).key;
			assert.equal(JSON.parse(Buffer.from(o.jwtOpenSsh.token.split('.')[0], 'base64url')).alg, 'EdDSA');
			assert.ok(JWT.verifyToken(o.jwtOpenSsh.token, k), `${b}: 토큰이 .pub 키로 검증된다`);
		}
		assert.deepEqual(o.jwtEnc, { noPw: '암호 걸린 개인 키입니다: 키 비밀번호를 넣으세요', pwField: true, wrong: '키 비밀번호가 틀렸습니다', token: { parts: 3, header: { alg: 'ES256', typ: 'JWT' } } });
		// /ssh 암호 걸린 PKCS#8 (Ed25519): 풀면 ssh-keygen 이 평문 키에서 낸 지문 (tests/fixtures/jwtkeys/fingerprints.txt)
		const edFp = fs.readFileSync(new URL('../fixtures/jwtkeys/fingerprints.txt', import.meta.url), 'utf8').match(/^ed25519 \d+ (\S+)/m)[1];
		assert.deepEqual(o.sshEnc, { pwField: true, fpBefore: 0, wrong: '키 비밀번호가 틀렸습니다', fp: edFp, format: 'PEM (PKCS#8, 암호 걸림 · 풀어서 읽음)' });
		// /ssh 암호 걸린 OpenSSH 키 (ssh-keygen, chacha20-poly1305): 맞으면 "맞습니다"와 암호 안에 있던 주석
		assert.deepEqual(o.sshOpenssh, { pwField: true, commentBefore: 0, wrong: '키 비밀번호가 틀렸습니다', ok: '키 비밀번호가 맞습니다 (이 브라우저 안에서만 풀었습니다)', comment: 'fixture-ed25519-chacha20-poly1305', format: 'OpenSSH (openssh-key-v1, 암호 걸림 · 풀어서 읽음)' });
		// /keystore "PEM 에서 추가": OpenSSL scrypt 로 암호를 건 P-256 키 + 짝 맞는 인증서 (키와 인증서 짝 확인까지 지나야 추가된다)
		assert.deepEqual(o.keystoreScrypt, { wrong: '키 비밀번호가 틀렸습니다', ok: '개인키 항목 "fixture-p256" 를 추가했습니다 (인증서 1개)', alias: 'fixture-p256' });
		// /ssh PuTTY .ppk: 암호 걸린 것(puttygen 기본 Argon2id)은 비밀번호로 MAC 확인, 암호 없는 것은 비밀번호 칸 없이 바로 확인, 주석을 고치면 MAC 오류
		const { download: ppkDl, ...ppkRest } = o.sshPpk;
		assert.deepEqual(ppkRest, { pwField: true, wrong: '키 비밀번호가 틀렸습니다 (또는 파일이 바뀌었습니다)', ok: '키 비밀번호가 맞습니다 (이 브라우저 안에서만 풀었습니다)', plainOk: 1, plainPwField: 0, tampered: 1 });
		// 풀린 .ppk 를 OpenSSH 형식으로 받은 파일: 이름은 확장자 없이 (Chromium 도 .txt 를 붙이지 않음), 다시 읽으면 puttygen 의 공개키·주석
		assert.equal(ppkDl.name, 'id_ed25519');
		const r = SK.analyzePrivate(ppkDl.text);
		assert.deepEqual([r.format, r.encrypted, r.comment], ['openssh', false, 'fixture-default']);
		assert.equal(SK.toOpenSshLine(r.pub).split(' ').slice(0, 2).join(' '), fs.readFileSync(new URL('../fixtures/ppk/default.pub', import.meta.url), 'utf8').trim().split(' ').slice(0, 2).join(' '));
		// /gclog jstat (JDK 21 Parallel 누수): GC 로그 요약이 아니라 jstat 요약, 횟수·첫 판정은 jstat.ts 와 같고 Old 그래프가 있다
		{
			const s = JS.summarize(JS.parseJstat(fs.readFileSync(new URL('../fixtures/jstat/21-Parallel-leak.gcutil.txt', import.meta.url), 'utf8')));
			assert.equal(o.jstat.gcSummary, 0, b);
			assert.match(o.jstat.meta, /^jstat -gcutil -t · 24줄 · [\d.]+초 동안/, b);
			assert.ok(o.jstat.tiles.some((t) => t.replace(/\s+/g, ' ') === `Full GC ${s.full.toLocaleString('ko-KR')}번`), `${b}: ${o.jstat.tiles}`);
			assert.ok(o.jstat.hint.startsWith(s.hints[0].title), `${b}: ${o.jstat.hint}`);
			assert.ok(o.jstat.chart >= 1, b);
		}
		// /gclog GC.heap_info (JDK 21 Serial 누수): jstat 이 아니라 heap_info 요약, 세대 두 줄, 첫 알림이 heapinfo.ts 의 Old 경고
		{
			const h = HI.parseHeapInfo(fs.readFileSync(new URL('../fixtures/heapinfo/21-Serial-leak.txt', import.meta.url), 'utf8'));
			assert.equal(o.heapInfo.jstat, 0, b);
			assert.match(o.heapInfo.meta, /^Serial · 한 번 찍은 값$/, b);
			assert.deepEqual(o.heapInfo.gens, ['def new generation', 'tenured generation'], b);
			assert.ok(o.heapInfo.hint.startsWith(HI.heapHints(h)[0].title) && /^Old 가 /.test(o.heapInfo.hint), `${b}: ${o.heapInfo.hint}`);
		}
		// /server-tools 메모리 탭 (ubuntu 20.04 free -k): KiB 로 짐작, 전체·available 칸이 linuxmem.ts 와 같고, MiB 를 고르면 전체가 1024배
		{
			const r = LM.parseFree(fs.readFileSync(new URL('../fixtures/linuxmem/ubuntu-20.04.free-k.txt', import.meta.url), 'utf8'));
			const gib = (n) => `${(n / 1024 ** 3).toLocaleString('ko-KR', { maximumFractionDigits: 2 })} GiB`;
			assert.match(o.freeMem.unit, /^짐작: KiB/, b);
			const flat = o.freeMem.tiles.map((t) => t.replace(/\s+/g, ' ').trim());
			assert.ok(flat.includes(`전체 ${gib(r.mem.total)}`), `${b}: ${flat}`);
			assert.ok(flat.some((t) => t.startsWith(`쓸 수 있음 (available) ${gib(r.mem.available)}`)), `${b}: ${flat}`);
			assert.deepEqual(o.freeMem.hints, LM.memHints(r).map((x) => x.title), b);
			assert.equal(o.freeMem.totalAsMiB.replace(/\s+/g, ' ').trim(), `전체 ${gib(r.mem.total * 1024)}`, b);
		}
		// /server-tools 디스크 탭 (debian df -hT): 알림 제목·마운트 순서가 linuxdisk.ts 와 같고, /proc 아래 줄만 흐리다
		{
			const d = LD.parseDf(fs.readFileSync(new URL('../fixtures/df/debian-bookworm.df-hT.txt', import.meta.url), 'utf8'));
			assert.deepEqual(o.df.hints, LD.dfHints(d).map((x) => x.title), b);
			assert.match(o.df.hints[0], /^\/full 디스크 96%/, b);
			assert.deepEqual(o.df.mounts, d.rows.map((r) => r.mount), b);
			assert.equal(o.df.dim, d.rows.filter((r) => LD.pseudo(r)).length, b);
		}
		// /server-tools 한도 탭 (dash -a + -aH): 알림이 ulimit.ts 와 같고, 열린 파일 줄이 1,024 · 4,096, 코어 줄이 1 MiB · 2 MiB (dash 의 512바이트 blocks)
		{
			const rd = (f) => fs.readFileSync(new URL(`../fixtures/ulimit/${f}`, import.meta.url), 'utf8');
			const l = UL.mergeHard(UL.parseLimits(rd('dash.ulimit-a.txt')), UL.parseLimits(rd('dash.ulimit-aH.txt'), true));
			assert.deepEqual(o.ulimit.hints, UL.limitHints(l).map((x) => x.title), b);
			const rows = o.ulimit.rows.map((r) => r.replace(/\s+/g, ' ').trim());
			assert.ok(rows.includes('열린 파일 (nofile) 1,024 4,096'), `${b}: ${rows}`);
			assert.ok(rows.includes('코어 덤프 크기 1 MiB 2 MiB'), `${b}: ${rows}`);
		}
		// /server-tools 소켓 (Rocky 9 ss -tanp): 타일은 정해진 순서, 알림 제목이 sockets.ts 와 같고, 포트 8080 이 맨 위
		{
			const s = SOC.parseSockets(fs.readFileSync(new URL('../fixtures/sockets/rocky-9.ss-tanp.txt', import.meta.url), 'utf8'));
			assert.deepEqual(o.sockets.tiles, ['ESTABLISHED', 'LISTEN', 'CLOSE_WAIT', 'TIME_WAIT', 'FIN_WAIT2'], b);
			assert.deepEqual(o.sockets.hints, SOC.socketHints(s).map((x) => x.title), b);
			assert.equal(o.sockets.ports[0], '8080', b);
			assert.match(o.sockets.meta, new RegExp(`^ss · 연결 ${s.conns.length}개 · `), b);
		}
		// /server-tools OOM (-Xmx1g 인 Java 를 256MiB 한도에서, dmesg -T): 타일·알림 제목이 oomkill.ts 와 같고, 표의 java 줄 RSS 는 페이지 × 4KiB
		{
			const ev = OOM.parseOomKill(fs.readFileSync(new URL('../fixtures/oomkill/java-xmx.dmesg-T.txt', import.meta.url), 'utf8'));
			const e = ev[0];
			assert.equal(o.oom.tiles[0], `죽은 프로세스 java (PID ${e.victim.pid})`, b);
			assert.equal(o.oom.tiles[2], '메모리 한도 256 MiB', b);
			assert.equal(o.oom.tiles.length, 3, b);
			assert.deepEqual(o.oom.hints, OOM.oomHints(ev).map((x) => x.title), b);
			assert.equal(o.oom.tasks.length, 1, b);
			assert.match(o.oom.tasks[0], new RegExp(`^${e.victim.pid} java [\\d.,]+ MiB 0$`), b);
			assert.match(o.oom.meta, /^Fri Dec 25 [\d:]+ 2026 · CONSTRAINT_MEMCG · 페이지 4KiB/, b);
		}
		// /server-tools 서비스 상태 (Ubuntu 24.04, ok·crash 를 한 번에): 알림은 systemctl.ts 와 같고, 표는 두 줄에 실패한 crash 만 붉게
		{
			const st = SVC.parseSystemctl(fs.readFileSync(new URL('../fixtures/systemctl/ubuntu-24.04.many.txt', import.meta.url), 'utf8'));
			assert.deepEqual(o.svc.hints, SVC.systemctlHints(st).map((x) => x.title), b);
			assert.equal(o.svc.hints.length, 2, b);
			assert.equal(o.svc.rows.length, 2, b);
			assert.match(o.svc.rows[0], new RegExp(`^ok\\.service Demo app \\(runs\\) active \\(running\\) ${st.units[0].mainPid} 돎 \\(sleep\\) static$`), b);
			assert.match(o.svc.rows[1], new RegExp(`^crash\\.service .* failed · exit-code ${st.units[1].mainPid} exited, status=3 static$`), b);
			assert.equal(o.svc.failed, 1, b);
		}
		// /docker 컨테이너 상태 (?tab=ps, docker inspect 열넷): 알림 제목이 dockerps.ts 와 같고, OOM 줄은 「OOM」, 붉은 줄은 실패한 것들
		{
			const p = DPS.parseDockerPs(fs.readFileSync(new URL('../fixtures/dockerps/inspect.json', import.meta.url), 'utf8'));
			assert.deepEqual(o.dockerps.hints, DPS.psHints(p).map((x) => x.title), b);
			assert.equal(o.dockerps.rows.length, 14, b);
			assert.ok(o.dockerps.rows.includes('tm-oom137 exited 137 OOM 0'), `${b}: ${o.dockerps.rows}`);
			assert.ok(o.dockerps.rows.includes('tm-kill137 exited 137 SIGKILL (OOM 아님) 0'), `${b}: ${o.dockerps.rows}`);
			assert.deepEqual(o.dockerps.red, ['tm-cmd127', 'tm-exit1', 'tm-kill137', 'tm-oom137', 'tm-perm126', 'tm-restarting', 'tm-segv139', 'tm-stop137'], b);
			assert.equal(o.dockerps.meta, 'docker inspect · 컨테이너 14개 · 문제 10개', b);
			// /docker 에서는 알림의 「OOM 탭」 이 서버 도구 OOM 탭 주소로
			assert.deepEqual(o.dockerps.tabLinks, ['OOM 탭 → /server-tools/?tab=oom'], b);
		}
		// /server-tools 열린 파일 (?tab=lsof, Rocky 9 lsof -nP -p): 알림 제목이 lsof.ts 와 같고, 표는 fd 64·파일 43·소켓 11·파이프 7, 지운 파일 둘
		{
			const l = LS.parseLsof(fs.readFileSync(new URL('../fixtures/lsof/rocky-9.lsof-nP.txt', import.meta.url), 'utf8'));
			const pid = LS.summarize(l)[0].pid;
			assert.deepEqual(o.lsof.hints, LS.lsofHints(l).map((x) => x.title), b);
			assert.deepEqual(o.lsof.procs, [`python3 ${pid} 64 43 11 7 1 2 2`], b);
			assert.deepEqual(o.lsof.deleted, [`/data/big.bin python3 ${pid} 43r 8.0 MiB`, `/data/old.log python3 ${pid} 44r 2.0 MiB`], b);
		}
		// /nginx 만들기 화면은 nginx.ts 기본값과 같고 백엔드를 둘로 하면 upstream 에 둘, /apache 는 apache.ts 기본값과 같고 RHEL·2.4.46 WebSocket 으로 바꾸면 그 설정
		assert.equal(o.nginxmake.conf.trim(), NG.build(NG.DEFAULTS).trim(), b);
		assert.equal(o.nginxmake.multi.trim(), NG.build({ ...NG.DEFAULTS, upstreams: ['app1:8080', 'app2:8080'] }).trim(), b);
		assert.equal(o.apache.conf.trim(), AP.build(AP.DEFAULTS).trim(), b);
		assert.equal(o.apache.head, '/etc/apache2/sites-available/app.conf', b);
		const rhelOld = { ...AP.DEFAULTS, layout: 'rhel', websocket: true, modernWs: false };
		assert.equal(o.apache.rhelOld.conf.trim(), AP.build(rhelOld).trim(), b);
		assert.equal(o.apache.rhelOld.head, '/etc/httpd/conf.d/app.conf', b);
		assert.deepEqual(o.apache.rhelOld.checks, AP.checks(rhelOld).map((c) => c.text), b);
		assert.match(o.apache.rhelOld.conf, /RewriteCond %\{HTTP:Upgrade\} =websocket \[NC\]/, b);
		// /traefik 화면의 세 파일·주의점은 traefik.ts 와 같다
		for (const [k, opt] of [['def', TR.DEFAULTS], ['file', { ...TR.DEFAULTS, provider: 'file', modern: false, upstreams: ['app1:8080 weight=2', 'app2:8080'], balance: 'least_conn' }]]) {
			const want = TR.build(opt);
			for (const f of ['compose', 'static', 'dynamic']) assert.equal(o.traefik[k][f].trim(), want[f].trim(), `${b} traefik ${k} ${f}`);
			assert.deepEqual(o.traefik[k].checks, TR.checks(opt).map((c) => c.text), `${b} traefik ${k}`);
		}
		// /caddy 화면의 Caddyfile·주의점은 caddy.ts 와 같다 (탭 들여쓰기 그대로)
		for (const [k, opt] of [['def', CD.DEFAULTS], ['multi', { ...CD.DEFAULTS, upstreams: ['app1:8080 weight=2', 'app2:8080'], healthPath: '/healthz', mode: 'spa' }]]) {
			assert.equal(o.caddy[k].conf.trim(), CD.build(opt).trim(), `${b} caddy ${k}`);
			assert.deepEqual(o.caddy[k].checks, CD.checks(opt).map((c) => c.text), `${b} caddy ${k}`);
		}
		assert.match(o.caddy.multi.conf, /^\t\t\tlb_policy weighted_round_robin 2 1$/m, b);
		// /haproxy 화면의 haproxy.cfg·제목(배치별 위치)·주의점은 haproxy.ts 와 같다
		for (const [k, opt, head] of [['def', HP.DEFAULTS, '/etc/haproxy/haproxy.cfg'], ['docker', { ...HP.DEFAULTS, layout: 'docker', rateLimit: 10, mode: 'spa', frontUrl: 'web:80' }, '/usr/local/etc/haproxy/haproxy.cfg']]) {
			assert.equal(o.haproxy[k].conf.trim(), HP.build(opt).trim(), `${b} haproxy ${k}`);
			assert.equal(o.haproxy[k].head, head, `${b} haproxy ${k}`);
			assert.deepEqual(o.haproxy[k].checks, HP.checks(opt).map((c) => c.text), `${b} haproxy ${k}`);
		}
		assert.match(o.haproxy.docker.conf, /^backend app_front\n {4}server front1 web:80$/m, b);
		// /envoy 화면의 envoy.yaml·주의점·실행 명령은 envoy.ts 와 같다
		for (const [k, opt] of [['def', EV.DEFAULTS], ['multi', { ...EV.DEFAULTS, upstreams: ['app1:8080 weight=2', 'app2:8080'], balance: 'ip_hash', healthPath: '/healthz', mode: 'spa', frontUrl: 'web:80', tls: 'none' }]]) {
			assert.equal(o.envoy[k].conf.trim(), EV.build(opt).trim(), `${b} envoy ${k}`);
			assert.deepEqual(o.envoy[k].checks, EV.checks(opt).map((c) => c.text), `${b} envoy ${k}`);
			assert.ok(o.envoy[k].run.includes(EV.runCommand(opt)), `${b} envoy ${k} run`);
		}
		assert.match(o.envoy.multi.conf, /^ {4}lb_policy: RING_HASH$/m, b);
		// /nginx 오류 로그 (?tab=errlog, 1.28 debian): 알림 제목이 nginxerr.ts 와 같고, 표는 info·notice 를 뺀 줄, /pool 의 「모두 죽음」 은 502
		{
			const evs = NGE.parseNginxError(fs.readFileSync(new URL('../fixtures/nginxerr/nginx-1.28-debian.error.txt', import.meta.url), 'utf8'));
			assert.deepEqual(o.nginxerr.hints, NGE.nginxHints(evs).map((x) => x.title), b);
			assert.equal(o.nginxerr.rows.length, evs.filter((e) => !['info', 'notice', 'debug'].includes(e.level)).length, b);
			assert.ok(o.nginxerr.rows.some((r) => / error 502 \/pool http:\/\/down_pool\/pool no live upstreams while connecting to upstream$/.test(r)), `${b}: ${o.nginxerr.rows}`);
			assert.match(o.nginxerr.meta, new RegExp(`^줄 ${evs.length}개 · `), b);
		}
		// /server-tools TCP 통계 (?tab=tcpstat, Ubuntu 24.04 overflow 의 nstat): 하나만이면 누적 알림, 이전 칸을 넣으면 그 사이 (tcpstat.ts 와 같은 제목)
		{
			const F = (f) => TS.parseTcpStat(fs.readFileSync(new URL(`../fixtures/netstat/ubuntu-24.04.overflow.${f}.txt`, import.meta.url), 'utf8'));
			const d = TS.diffTcpStat(F('before.nstat'), F('nstat'));
			assert.deepEqual(o.tcpstat.once, TS.tcpStatHints(F('nstat')).map((x) => x.title), b);
			assert.deepEqual(o.tcpstat.diff, TS.tcpStatHints(d, true).map((x) => x.title), b);
			assert.match(o.tcpstat.diff[0], /^accept 대기열 넘침 160번/, b);
			assert.equal(o.tcpstat.head, '카운터 뜻 그 사이', b);
			assert.ok(o.tcpstat.rows.includes('TcpExtListenOverflows accept 대기열 넘침 160'), `${b} ${o.tcpstat.rows}`);
			assert.match(o.tcpstat.meta, /^nstat -az · 카운터 \d+개 · 이전 스냅숏을 뺀 값/, b);
		}
		// /server-tools 커널 설정 (?tab=sysctl, Alpine busybox sysctl <키...>, --sysctl 로 건 나쁜 값): 알림 제목이 sysctl.ts 와 같고, 고치기 설정·표
		{
			const s = SC.parseSysctl(fs.readFileSync(new URL('../fixtures/sysctl/alpine-3.20.bad.sysctl-keys.txt', import.meta.url), 'utf8'));
			assert.deepEqual(o.sysctl.hints, SC.sysctlHints(s).map((x) => x.title), b);
			assert.equal(o.sysctl.hints[0], 'accept 대기열 상한 somaxconn 128', b);
			assert.equal(o.sysctl.fix, SC.fixConf(s), b);
			assert.equal(o.sysctl.rows.length, SC.keyRows(s).length, b);
			assert.ok(o.sysctl.rows.includes('net.ipv4.ip_local_port_range 40000 41000 나가는 연결에 쓰는 포트 범위 32768 60999'), `${b} ${o.sysctl.rows}`);
			assert.equal(o.sysctl.meta, 'sysctl <키...> · 키 8개', b);
		}
		// /server-tools 컨테이너 한도 (?tab=cgroup, --memory 1g --cpus 1.5): 알림이 cgroup.ts 와 같고 (JVM 기본값 SerialGC), 표에 CPU 1.5개·1 GiB
		{
			const c = CG.parseCgroup(fs.readFileSync(new URL('../fixtures/cgroup/java.grep.txt', import.meta.url), 'utf8'));
			assert.deepEqual(o.cgroup.hints, CG.cgroupHints(c).map((x) => x.title), b);
			assert.equal(o.cgroup.hints[0], 'JVM 기본값: 최대 힙 256 MiB · CPU 2개 · SerialGC', b);
			assert.deepEqual(o.cgroup.rows.slice(0, 1), ['CPU 한도 (cpu.max) 1.5개'], b);
			assert.ok(o.cgroup.rows.includes('메모리 한도 (memory.max) 1 GiB'), `${b} ${o.cgroup.rows}`);
			assert.match(o.cgroup.meta, /^grep \. · 파일 \d+개$/, b);
		}
		// /server-tools 프로세스 상세 (?tab=procstatus, 스레드 500개 JVM · CPU 하나): 알림이 procstatus.ts 와 같고 표에 스레드 수·CPU 0 (1개)
		{
			const p = PST.parseProcStatus(fs.readFileSync(new URL('../fixtures/procstatus/threads.status.txt', import.meta.url), 'utf8'));
			assert.deepEqual(o.procstatus.hints, PST.procStatusHints(p).map((x) => x.title), b);
			assert.equal(o.procstatus.hints.at(-1), 'CPU 하나에 묶임 (Cpus_allowed_list 0)', b);
			assert.ok(o.procstatus.rows.includes(`스레드 ${p.threads}`), `${b} ${o.procstatus.rows}`);
			assert.ok(o.procstatus.rows.includes('쓸 수 있는 CPU (Cpus_allowed_list) 0 (1개)'), `${b} ${o.procstatus.rows}`);
			// 알림 본문의 탭 이름은 링크, 누르면 그 탭으로
			assert.deepEqual(o.procstatus.links, ['한도 탭', '컨테이너 한도 탭'], b);
			assert.deepEqual(o.procstatus.after, { tab: 'cgroup', cgroupInput: true }, b);
		}
		// 진단 탭마다 「예시」 단추: 정답 자료를 불러와 알림이 나온다 (빌드한 사이트에서 tests/fixtures 의 파일이 따로 받는 조각으로 실림)
		assert.deepEqual(Object.keys(o.samples).sort(), ['cgroup', 'disk', 'errlog', 'iostat', 'limits', 'lsof', 'mem', 'oom', 'procstatus', 'ps', 'sockets', 'svc', 'sysctl', 'tcpstat', 'top', 'vmstat'], b);
		for (const [k, hints] of Object.entries(o.samples)) assert.ok(hints.length >= 1, `${b} ${k}: ${hints}`);
		assert.deepEqual(o.samples.oom, o.oom.hints, b);
		assert.deepEqual(o.samples.svc, o.svc.hints, b);
		assert.deepEqual(o.samples.errlog, o.nginxerr.hints, b);
		// /server-tools iostat (Ubuntu -xz): 알림 제목이 iostat.ts 와 같고 (첫째가 w_await 105ms 오류), 장치 vda, 새 칸
		{
			const s = IO.parseIostat(fs.readFileSync(new URL('../fixtures/iostat/ubuntu-24.04.xz.txt', import.meta.url), 'utf8'));
			assert.deepEqual(o.iostat.hints, IO.iostatHints(s).map((x) => x.title), b);
			assert.match(o.iostat.hints[0], /^vda: 요청 하나에 105/, b);
			assert.deepEqual(o.iostat.devs, ['vda'], b);
			assert.match(o.iostat.meta, /^보고 2개 중 마지막 · CPU 12개 · iowait [\d.]+% · steal [\d.]+% · 새 sysstat 칸/, b);
		}
		// /server-tools top (busybox, 화면 둘): 알림 제목이 top.ts 와 같고, 표는 %CPU 큰 순, 마지막 화면
		{
			const t = TP.parseTop(fs.readFileSync(new URL('../fixtures/top/busybox.2.txt', import.meta.url), 'utf8'));
			assert.deepEqual(o.top.hints, TP.topHints(t).map((x) => x.title), b);
			assert.deepEqual(o.top.pids, [...t.procs].sort((x, y) => y.cpu - x.cpu).map((x) => String(x.pid)), b);
			assert.equal(o.top.meta, 'busybox top · 화면 2개 중 마지막 · %CPU 큰 순 15개 · %CPU 는 전체 CPU 가 100%', b);
		}
		// /server-tools vmstat (Rocky 9, CPU 1개): 알림 제목이 vmstat.ts 와 같고, 표는 13칸, 3줄 평균
		{
			const v = VS.parseVmstat(fs.readFileSync(new URL('../fixtures/vmstat/rocky-9.txt', import.meta.url), 'utf8'));
			assert.deepEqual(o.vmstat.hints, VS.vmstatHints(v, 1).map((x) => x.title), b);
			assert.match(o.vmstat.hints[0], /^CPU 를 기다리는 프로세스가/, b);
			assert.equal(o.vmstat.rows.length, 13, b);
			assert.match(o.vmstat.meta, /^3줄 평균 · /, b);
		}
		// /vuln java -version (Temurin 8): 「java -version 에서 1개」, 안내 줄은 vuln.ts 와 같다
		{
			const p = V.parseInput(fs.readFileSync(new URL('../fixtures/javaversion/temurin-8.version.txt', import.meta.url), 'utf8'));
			assert.deepEqual(o.javaVersion, { status: 'java -version 에서 1개', notes: p.notes, enabled: true }, b);
			assert.match(p.notes[0], /^Eclipse Temurin 1\.8\.0_514 \(HotSpot Server VM\): Java 8\.0\.514 의/);
		}
		// /gclog NMT (JDK 21 G1): heap_info 가 아니라 NMT 요약, 알림 제목이 nmt.ts 와 같고 범주가 committed 큰 순
		{
			const n = NM.parseNmt(fs.readFileSync(new URL('../fixtures/nmt/21-G1.summary.txt', import.meta.url), 'utf8'));
			assert.equal(o.nmt.heapinfo, 0, b);
			assert.match(o.nmt.meta, new RegExp(`^전체 committed .* · 스레드 ${n.threads}개 · 클래스`), b);
			assert.deepEqual(o.nmt.hints, NM.nmtHints(n).map((x) => x.title), b);
			assert.deepEqual(o.nmt.cats, [...n.categories].sort((x, y) => y.committed - x.committed).map((c) => c.name), b);
		}
		// /docker JVM 탭 -XshowSettings (JDK 17, 1 GiB·1 CPU): 칸이 1024m·1·17 로, 계산 최대 힙 256 MiB 를 JVM 은 247.50M 로 찍어도 같다고
		assert.deepEqual([o.jvmShowSettings.mem, o.jvmShowSettings.cpu, o.jvmShowSettings.jdk], ['1024m', '1', '17'], b);
		assert.match(o.jvmShowSettings.read, /메모리 1(\.0)? ?Gi?B · CPU 1 · JDK 17/, b);
		assert.match(o.jvmShowSettings.cmp, /^✓ JVM 이 찍은 최대 힙 247\.50? MiB 이 아래 계산.*Serial GC 는 생존 공간/, b);
		assert.match(o.jvmShowSettings.heap, /^256(\.0)? ?MiB$/, b);
		// /keystore keytool 출력 읽기 (JDK 21 한국어 -list -v): 항목 3개, 만료 배지는 날짜에 따라 바뀌어 꼴만. 지문은 출력의 SHA256 줄
		{
			const kt = KT.parseKeytoolText(fs.readFileSync(new URL('../fixtures/keytooltext/21-ko-j21-jks.v.txt', import.meta.url), 'utf8'));
			// 저장소 유형은 출력 그대로(jks); 화면 글꼴 설정에 따라 대문자로 보일 수 있어 대소문자는 보지 않는다
			assert.match(o.keytoolText.summary, /^jks · 항목 3개$/i, b);
			assert.deepEqual(o.keytoolText.rows.map((r) => [r[0], r[1], r[2], r[4]]), kt.entries.map((e) => [e.alias, e.type, e.chain.map((c) => c.owner).join(' ← '), e.chain[0].sha256]), b);
			for (const r of o.keytoolText.rows) assert.match(r[3], /^(\d+일 남음|만료됨 \(\d+일 지남\)) \d{4}\. \d\d\. \d\d\.$/, b);
			assert.equal(o.keytoolText.notices, 0, b);
			assert.match(o.keytoolText.bug, /JDK 25 한국어 메시지의 버그/, b);
		}
		// /x509 openssl -text 출력 (PEM 없음): 주체는 「C = KR」(1.1) 을 「C=KR」 로, IPv6 SAN 은 줄인 꼴로. 기간 배지는 날짜에 따라 바뀌어 있는지만
		assert.deepEqual(o.x509Text, { cards: 1, subject: 'C=KR, ST=Seoul, O=Fixture Org, OU=Dev, CN=www.test.example', sans: 'DNS:www.test.example, DNS:*.api.test.example, IP:192.0.2.10, IP:2001:db8::1, email:ops@test.example, URI:https://test.example/id', status: 1, notice: true, chain: 0 }, b);
		// /x509 개인 키 짝: 맞는 키 ✓, 다른 키 ✗ (nginx key values mismatch), 암호 걸린 키는 비밀번호를 넣으면 ✓. 키는 인증서 목록에 끼지 않음
		const mis = '✗ PRIVATE KEY 는 넣은 인증서 어느 것과도 짝이 맞지 않습니다. nginx 는 key values mismatch, Tomcat·Spring Boot 는 시작하지 못합니다: 다른 CSR 로 받은 인증서이거나 키를 다시 만든 경우입니다.';
		assert.deepEqual(o.x509Key, { ok: '✓ PRIVATE KEY 는 #1 fixture-p256 인증서와 짝이 맞습니다', bad: mis, encNoPw: 'ENCRYPTED PRIVATE KEY: 암호 걸린 개인 키입니다: 키 비밀번호를 넣으면 짝을 확인합니다', encOk: '✓ ENCRYPTED PRIVATE KEY 는 #1 fixture-p256 인증서와 짝이 맞습니다', csr: '✓ PRIVATE KEY 로 만든 CSR: chain.example / ✗ PRIVATE KEY 는 넣은 인증서와 짝이 맞지 않습니다 (CSR 과는 맞음): 이 CSR 로 받은 인증서가 아닙니다.', certCards: 1 });
		// 확장자 없는 이름 내려받기: 화면에 보인 이름 그대로 (download.ts 가 없으면 Chromium 은 myapp.txt)
		assert.deepEqual(o.dlNames, { logrotate: { shown: 'myapp', got: 'myapp' } });
		// /jwt 헤더 점검: 자기 jwk 로 서명한 토큰은 검증 키를 넣지 않아도 "스스로 보증" 오류
		assert.deepEqual(o.jwtHeader, ['헤더 키(jwk)로 서명이 맞음: 토큰이 스스로 보증함']);
		// 탭 주소는 urlTab 한 곳에서: 누르면 ?tab= 이 적히고, ?tab=view 는 EPUB 뷰어를 만들고, ?tab=jq 는 예제를 jq 용으로 바꾼다
		{
			const { jsonInput, ...rest } = o.tabExtras;
			assert.deepEqual(rest, { curl: '?tab=verbose', nginx: '?tab=read', http: '?tab=cors', epubIframe: 1 });
			assert.equal(jsonInput, JQ_SAMPLE);
		}
		// HS 시크릿 칸에 키: 서명하지 않고 알림 (공개 키면 짝인 개인 키를). 보통 시크릿은 서명
		{
			const H = 'HS256 시크릿 칸에 ';
			const W = '키가 들어 있습니다. 키 글자를 HMAC 비밀로 쓰면 그 키를 아는 누구나 같은 토큰을 만듭니다. ';
			assert.deepEqual(o.hsKeyAsSecret, {
				pem: { error: `${H}${W}이 키로 서명하려면 알고리즘을 RS256(으)로 바꾸세요`, token: 1 },
				pub: { error: `${H}공개 ${W}공개 키로는 서명할 수 없으니 짝인 개인 키를 넣고 알고리즘을 EdDSA(으)로 바꾸세요`, token: 1 },
				secret: { error: null, token: 3 }
			});
		}
		// /jwt 서명 탭의 PuTTY .ppk (v3, 암호 있음): 틀린 비밀번호는 알리고, 맞으면 만든 토큰이 같은 키의 .pub 로 검증된다
		assert.equal(o.jwtPpk.wrongPw, '키 비밀번호가 틀렸습니다 (또는 파일이 바뀌었습니다)');
		{
			const [h, p, sig] = o.jwtPpk.token.split('.');
			assert.equal(JSON.parse(Buffer.from(h, 'base64url')).alg, 'EdDSA');
			const [type, b64] = fs.readFileSync(new URL('../fixtures/ppk/default.pub', import.meta.url), 'utf8').trim().split(/\s+/);
			assert.equal(type, 'ssh-ed25519');
			const pub = crypto.createPublicKey({ key: JWT.openSshPublicJwk(type, b64), format: 'jwk' });
			assert.ok(crypto.verify(null, Buffer.from(`${h}.${p}`), pub, Buffer.from(sig, 'base64url')), 'default.pub 로 검증');
		}
		// /ssh 키 탭의 「이 키로 JWT 서명」 → /jwt 서명 탭 (EdDSA, 키, 비밀번호 칸). 공개키만이면 단추 없음
		assert.deepEqual(o.sshToJwt, { pubOnly: 0, search: '?tab=sign', alg: 'EdDSA', keyHead: '-----BEGIN OPENSSH PRIVATE KEY-----', pwField: true });
		// /keypair 의 「이 키로 JWT 서명」: Ed25519 → EdDSA, P-384 → ES384, 헤더에 kid(RFC 7638 thumbprint, base64url 43자). X25519 는 단추 없음
		assert.deepEqual(o.keypairToJwt, {
			ed25519: { generated: true, button: 1, alg: 'EdDSA', header: { alg: 'EdDSA', kid: true } },
			p384: { generated: true, button: 1, alg: 'ES384', header: { alg: 'ES384', kid: true } },
			x25519: { generated: true, button: 0 }
		});
		// 홈에 붙여 넣은 키 → JWT 서명 추천: 키에 맞는 알고리즘으로 (기본 HS256 그대로면 키 글자를 HMAC 비밀로 쓴다)
		assert.deepEqual(o.homeKeyToJwt, { openssh: { alg: 'EdDSA', search: '?tab=sign' }, pem: { alg: 'RS256', search: '?tab=sign' } });
		// 탭 바꾸기·jq 공유 링크 뒤 다른 도구 → 뒤로: 주소와 화면이 함께 돌아온다
		assert.deepEqual(o.historyBack, { curl: { path: '/curl/', h1: 'curl 변환 · -v 분석' }, jq: { path: '/json/', h1: 'JSON 포매터 · jq · 스키마' } });
		// RFC 7797 떼어 낸 토큰: 디코딩 실패 대신 안내와 crit·b64 점검
		assert.deepEqual(o.jwtDetached, { note: '내용을 떼어 낸(detached) 토큰입니다: 가운데가 비어 있고, 내용은 따로 전달됩니다 (RFC 7515 부록 F·RFC 7797).', issues: ['crit: b64', 'b64: false (서명 입력에 내용을 그대로 씀)'], verify: '내용을 떼어 낸 토큰이라 서명을 확인할 수 없습니다: 따로 받은 내용을 가운데에 넣으세요 (b64:false 면 내용 그대로, 아니면 base64url 로)' });
		assert.deepEqual(o.dockerTab, { url: '/docker/?tab=jvm', selected: 'JVM 메모리', paketo: true, afterClick: '?tab=stats', first: '' });
		assert.match(h.k8s[2], /최대 힙 3,072MB -Xmx .*GC G1 옵션으로 고름/);
		assert.deepEqual(o.emojiMore, { label: '더 보기 (1,683개 남음)', after: 720, label2: '더 보기 (1,203개 남음)', clicks: 4, all: 1923, gone: 0, reset: 240 });
		assert.equal(o.emojiTabStops, 1);
		const p = o.emojiPerRow;
		const last = o.emojiTotal - 1;
		assert.ok(p >= 10, `${p}`);
		assert.deepEqual(o.emojiMoves, [1, 2, 1, 1 + p, 1 + 2 * p, 1 + p, p, p - 1, p - 2, last, last, last, 0, 0]);
		assert.equal(o.emojiLeft, -1);
		assert.equal(o.emojiBack, true);
		assert.deepEqual(o.emojiPicked, { label: '활짝 웃는 얼굴', shown: '😀', name: '활짝 웃는 얼굴' });
	});

it('세 브라우저가 한 줄의 이모지 칸 수까지 같다 (같은 창 크기 1280)', () => {
	assert.equal(new Set(['chromium', 'firefox', 'webkit'].map((b) => read(b).emojiPerRow)).size, 1);
});
