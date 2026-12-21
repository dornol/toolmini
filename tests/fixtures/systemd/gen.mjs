// servertools.ts 로 systemd 유닛·logrotate 설정을 만든다 → <폴더>/units/*.service, <폴더>/logrotate/*.conf, <폴더>/expect/*.txt (유닛이 넘겨야 할 인자·환경 변수)
// jiti gen.mjs <폴더>
import fs from 'node:fs';
import path from 'node:path';
import { buildUnit, buildLogrotate, SPRING_UNIT, DEFAULT_LOGROTATE } from '../../../src/lib/servertools.ts';

const RUN = '/usr/bin/java /opt/myapp/Env.java';
// 사용자가 적은 그대로 앱에 가야 하는 값: %(systemd 지정자), 역슬래시(C 이스케이프), 따옴표, 앞뒤 공백
export const ARGS = ['--pct=50%', '--heap=/var/tmp/heap_%p.hprof', '--path=C:\\new\\top'];
export const ENV = [
	['T_Q', 'say "hi"'],
	['T_PCT', '100%'],
	['T_SPEC', 'host=%H'],
	['T_BS', 'C:\\new\\top'],
	['T_SP', ' a  b '],
	['T_DOLLAR', '$HOME and ${USER}']
];

export const UNITS = {
	full: { ...SPRING_UNIT, name: 'full', description: 'Full 100% app', execStart: `${RUN} ${ARGS.join(' ')}`, env: [['T_NAME', 'full'], ...ENV] },
	'no143': { ...SPRING_UNIT, name: 'no143', execStart: RUN, env: [['T_NAME', 'no143']], successExit143: false },
	minimal: { ...SPRING_UNIT, name: 'minimal', group: 'app', execStart: RUN, env: [['T_NAME', 'minimal']], restart: 'no', hardening: false, environmentFile: '', memoryMax: '', limitNofile: '', timeoutStopSec: 0 }
};

export const LOGROTATE = {
	copytruncate: { ...DEFAULT_LOGROTATE, paths: '/var/log/myapp/*.log' },
	create: { ...DEFAULT_LOGROTATE, paths: '/var/log/myapp2/*.log', method: 'create', postrotate: 'kill -USR1 $(cat /run/writer2.pid)', su: '' }
};

export function write(dir) {
	for (const d of ['units', 'logrotate', 'expect']) fs.mkdirSync(path.join(dir, d), { recursive: true });
	for (const [n, o] of Object.entries(UNITS)) {
		fs.writeFileSync(path.join(dir, 'units', `${n}.service`), buildUnit(o).unit);
		const want = [...(n === 'full' ? ARGS : []).map((a) => `arg\t${a}`), ...o.env.map(([k, v]) => `env\t${k}=${v}`).sort(), 'user\tapp'];
		fs.writeFileSync(path.join(dir, 'expect', `${n}.txt`), want.join('\n') + '\n');
	}
	for (const [n, o] of Object.entries(LOGROTATE)) fs.writeFileSync(path.join(dir, 'logrotate', `${n}.conf`), buildLogrotate(o).conf);
}

if (process.argv[1]?.endsWith('gen.mjs')) write(process.argv[2]);
