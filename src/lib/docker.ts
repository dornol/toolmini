/**
 * docker run ↔ docker compose 변환.
 * docker create / docker compose create 로 만든 컨테이너의 docker inspect 결과가 같아지는지로 검증했다.
 */
import { parse as parseYaml, Document, isScalar, isSeq, visit, Scalar, Pair } from 'yaml';
import { shellSplit, shellQuote } from './curl.js';

export class DockerError extends Error {}

/** 실제 docker compose(v5.6)로 확인: volumes_from 의 :ro 를 무시하고 쓰기 가능하게 붙인다 */
const ROFROM = 'volumes_from 의 :ro 는 docker compose(5.6 기준)가 무시해 쓰기 가능하게 붙습니다. compose 로 옮겨도 읽기 전용이 되지 않으니, 읽기 전용이어야 하면 volumes 에 그 볼륨을 직접 :ro 로 적으세요';

type Obj = Record<string, unknown>;
export type Note = { level: 'warn' | 'info'; text: string };
export type Service = { name: string; svc: Obj; notes: Note[] };

// ── 명령 나누기 ──

/** 따옴표 밖의 줄바꿈·;·&& 로 명령을 나눈다 (\ 줄 이음은 한 명령) */
export function splitCommands(src: string): string[] {
	const out: string[] = [];
	let cur = '';
	let q: string | null = null;
	for (let i = 0; i < src.length; i++) {
		const c = src[i];
		if (q) {
			cur += c;
			if (c === '\\' && q === '"') cur += src[++i] ?? '';
			else if (c === q) q = null;
			continue;
		}
		if (c === "'" || c === '"') {
			q = c;
			cur += c;
		} else if (c === '\\' && (src[i + 1] === '\n' || (src[i + 1] === '\r' && src[i + 2] === '\n'))) {
			i += src[i + 1] === '\r' ? 2 : 1;
			cur += ' ';
		} else if (c === '\\') {
			cur += c + (src[i + 1] ?? '');
			i++;
		} else if (c === '\n' || c === ';' || (c === '&' && src[i + 1] === '&')) {
			if (c === '&') i++;
			if (cur.trim()) out.push(cur.trim());
			cur = '';
		} else if (c === '#' && (i === 0 || /\s/.test(src[i - 1]))) {
			// 주석
			while (i < src.length && src[i] !== '\n') i++;
			i--;
		} else cur += c;
	}
	if (q) throw new DockerError('따옴표가 닫히지 않았습니다');
	if (cur.trim()) out.push(cur.trim());
	return out;
}

// ── docker run 옵션 표 ──

type Ctx = { svc: Obj; notes: Note[]; networks: Set<string>; volumes: Set<string>; extNet: string[]; pendingNet: [string, unknown, boolean][] };
type Opt = { names: string[]; value: boolean; apply: (c: Ctx, v: string) => void };

const listPush = (o: Obj, k: string, v: unknown) => ((o[k] as unknown[]) ??= []).push(v);
const mapSet = (o: Obj, k: string, mk: string, v: unknown) => (((o[k] as Obj) ??= {})[mk] = v);
const boolVal = (v: string) => v === '' || v === 'true' || v === '1';
const splitKV = (s: string): [string, string | null] => {
	const i = s.indexOf('=');
	return i < 0 ? [s, null] : [s.slice(0, i), s.slice(i + 1)];
};
/** compose 는 값 안의 $ 를 변수로 바꾸므로 $$ 로 적어야 그대로 들어간다 */
const esc = (s: string) => s.replace(/\$/g, '$$$$');
const PWD_RE = /^(\$\(pwd\)|\$\{PWD\}|\$PWD|`pwd`)(?=\/|:|$)/;
const hostPath = (s: string) => s.replace(PWD_RE, '.');

function volumeShort(c: Ctx, v: string) {
	// 이름 있는 볼륨은 최상위 volumes 에 선언 (같은 이름을 그대로 쓰도록 name 지정)
	const parts = v.split(':');
	if (parts.length >= 2) {
		const src = parts[0];
		if (!/^[./~$`]/.test(src) && !src.includes('/') && !/^[A-Za-z]$/.test(src)) c.volumes.add(src);
		if (PWD_RE.test(src)) parts[0] = hostPath(src);
		else parts[0] = esc(parts[0]);
		listPush(c.svc, 'volumes', parts.join(':'));
	} else listPush(c.svc, 'volumes', esc(v));
}

function mount(c: Ctx, v: string) {
	const m: Obj = {};
	let readOnly = false;
	for (const part of v.split(',')) {
		const [k, val] = splitKV(part.trim());
		switch (k) {
			case 'type':
				m.type = val;
				break;
			case 'source':
			case 'src':
				m.source = val;
				break;
			case 'target':
			case 'destination':
			case 'dst':
				m.target = val;
				break;
			case 'readonly':
			case 'ro':
				readOnly = val === null || boolVal(val);
				break;
			case 'bind-propagation':
				mapSet(m, 'bind', 'propagation', val);
				break;
			case 'bind-recursive':
				mapSet(m, 'bind', 'recursive', val);
				break;
			case 'volume-nocopy':
				mapSet(m, 'volume', 'nocopy', val === null || boolVal(val));
				break;
			case 'volume-subpath':
				mapSet(m, 'volume', 'subpath', val);
				break;
			case 'tmpfs-size':
				mapSet(m, 'tmpfs', 'size', /^\d+$/.test(val ?? '') ? Number(val) : val);
				break;
			case 'tmpfs-mode':
				mapSet(m, 'tmpfs', 'mode', parseInt(val ?? '0', 8));
				break;
			case 'consistency':
				m.consistency = val;
				break;
			default:
				c.notes.push({ level: 'warn', text: `--mount 의 ${k} 는 옮기지 못했습니다` });
		}
	}
	m.type ??= 'volume';
	if (readOnly) m.read_only = true;
	if (m.type === 'volume' && typeof m.source === 'string') c.volumes.add(m.source);
	if (m.type === 'bind' && typeof m.source === 'string') m.source = hostPath(m.source);
	listPush(c.svc, 'volumes', m);
}

function network(c: Ctx, v: string) {
	if (['host', 'none', 'bridge', 'default'].includes(v) || v.startsWith('container:')) {
		if (v === 'bridge' || v === 'default') {
			c.svc.network_mode = 'bridge';
			c.notes.push({ level: 'info', text: '--network bridge: compose 는 기본으로 프로젝트 전용 네트워크를 만들지만, 그대로 docker 기본 bridge 를 쓰도록 network_mode: bridge 로 옮겼습니다. 서비스 이름으로 서로 찾으려면 이 줄을 지우세요' });
		} else c.svc.network_mode = v;
		return;
	}
	const [name] = v.split(',');
	c.networks.add(name);
	const nets = ((c.svc.networks as Obj) ??= {});
	nets[name] ??= null;
	if (!c.extNet.includes(name)) c.extNet.push(name);
}
/** --network-alias·--ip 는 --network 보다 앞에 와도 되므로 다 읽은 뒤에 붙인다 */
function netAttr(c: Ctx, key: string, v: unknown, list = false) {
	c.pendingNet.push([key, v, list]);
}
function applyNetAttr(c: Ctx, key: string, v: unknown, list: boolean) {
	const nets = c.svc.networks as Obj | undefined;
	const names = nets ? Object.keys(nets) : [];
	if (!nets || !names.length) {
		c.notes.push({ level: 'warn', text: `--${key.replace(/_/g, '-')} 는 --network 로 사용자 네트워크를 지정해야 의미가 있습니다` });
		return;
	}
	const n = names[names.length - 1];
	const o = ((nets[n] as Obj | null) ?? {}) as Obj;
	if (list) ((o[key] as unknown[]) ??= []).push(v);
	else o[key] = v;
	nets[n] = o;
}

const health = (c: Ctx) => ((c.svc.healthcheck as Obj) ??= {});

const O = (names: string, value: boolean, apply: Opt['apply']): Opt => ({ names: names.split(' '), value, apply });
const OPTS: Opt[] = [
	O('-d --detach', false, () => {}),
	O('--rm', false, (c) => c.notes.push({ level: 'info', text: '--rm 은 compose 에 해당 항목이 없습니다 (docker compose run --rm 으로 일회성 실행할 때만 의미)' })),
	O('-i --interactive', false, (c, v) => boolVal(v) && (c.svc.stdin_open = true)),
	O('-t --tty', false, (c, v) => boolVal(v) && (c.svc.tty = true)),
	O('--name', true, (c, v) => (c.svc.container_name = v)),
	O('-p --publish', true, (c, v) => listPush(c.svc, 'ports', v)),
	O('-P --publish-all', false, (c) => c.notes.push({ level: 'warn', text: '-P(--publish-all)는 compose 에 없습니다. ports 에 필요한 포트를 적으세요' })),
	O('--expose', true, (c, v) => listPush(c.svc, 'expose', v)),
	O('-e --env', true, (c, v) => {
		const [k, val] = splitKV(v);
		mapSet(c.svc, 'environment', k, val === null ? null : esc(val));
	}),
	O('--env-file', true, (c, v) => listPush(c.svc, 'env_file', v)),
	O('-v --volume', true, volumeShort),
	O('--mount', true, mount),
	O('--tmpfs', true, (c, v) => listPush(c.svc, 'tmpfs', v)),
	O('--network --net', true, network),
	O('--network-alias --net-alias', true, (c, v) => netAttr(c, 'aliases', v, true)),
	O('--ip', true, (c, v) => netAttr(c, 'ipv4_address', v)),
	O('--ip6', true, (c, v) => netAttr(c, 'ipv6_address', v)),
	O('--link-local-ip', true, (c, v) => netAttr(c, 'link_local_ips', v, true)),
	O('--mac-address', true, (c, v) => (c.svc.mac_address = v)),
	O('--restart', true, (c, v) => (c.svc.restart = v)),
	O('-w --workdir', true, (c, v) => (c.svc.working_dir = v)),
	O('-u --user', true, (c, v) => (c.svc.user = v)),
	O('--entrypoint', true, (c, v) => (c.svc.entrypoint = [esc(v)])), // '' 는 [""]: docker run --entrypoint '' 과 똑같이 null 이 된다
	O('-h --hostname', true, (c, v) => (c.svc.hostname = v)),
	O('--domainname', true, (c, v) => (c.svc.domainname = v)),
	O('--add-host', true, (c, v) => listPush(c.svc, 'extra_hosts', v.replace(/^([^:=]+)=/, '$1:'))),
	O('--dns', true, (c, v) => listPush(c.svc, 'dns', v)),
	O('--dns-search', true, (c, v) => listPush(c.svc, 'dns_search', v)),
	O('--dns-option --dns-opt', true, (c, v) => listPush(c.svc, 'dns_opt', v)),
	O('-l --label', true, (c, v) => {
		const [k, val] = splitKV(v);
		mapSet(c.svc, 'labels', k, esc(val ?? ''));
	}),
	O('--label-file', true, (c, v) => listPush(c.svc, 'label_file', v)),
	O('--annotation', true, (c, v) => {
		const [k, val] = splitKV(v);
		mapSet(c.svc, 'annotations', k, esc(val ?? ''));
	}),
	O('--log-driver', true, (c, v) => mapSet(c.svc, 'logging', 'driver', v)),
	O('--log-opt', true, (c, v) => {
		const lg = ((c.svc.logging as Obj) ??= {});
		const [k, val] = splitKV(v);
		mapSet(lg, 'options', k, val ?? '');
	}),
	O('-m --memory', true, (c, v) => (c.svc.mem_limit = v)),
	O('--memory-reservation', true, (c, v) => (c.svc.mem_reservation = v)),
	O('--memory-swap', true, (c, v) => (c.svc.memswap_limit = /^-?\d+$/.test(v) ? Number(v) : v)),
	O('--memory-swappiness', true, (c, v) => (c.svc.mem_swappiness = Number(v))),
	O('--cpus', true, (c, v) => (c.svc.cpus = Number(v))),
	O('-c --cpu-shares', true, (c, v) => (c.svc.cpu_shares = Number(v))),
	O('--cpu-period', true, (c, v) => (c.svc.cpu_period = Number(v))),
	O('--cpu-quota', true, (c, v) => (c.svc.cpu_quota = Number(v))),
	O('--cpu-rt-period', true, (c, v) => (c.svc.cpu_rt_period = Number(v))),
	O('--cpu-rt-runtime', true, (c, v) => (c.svc.cpu_rt_runtime = Number(v))),
	O('--cpuset-cpus', true, (c, v) => (c.svc.cpuset = v)),
	O('--cpuset-mems', true, (c) => c.notes.push({ level: 'warn', text: '--cpuset-mems 는 compose 에 없습니다' })),
	O('--pids-limit', true, (c, v) => (c.svc.pids_limit = Number(v))),
	O('--oom-kill-disable', false, (c, v) => boolVal(v) && (c.svc.oom_kill_disable = true)),
	O('--oom-score-adj', true, (c, v) => (c.svc.oom_score_adj = Number(v))),
	O('--shm-size', true, (c, v) => (c.svc.shm_size = v)),
	O('--ulimit', true, (c, v) => {
		const [k, val] = splitKV(v);
		const [soft, hard] = (val ?? '').split(':');
		mapSet(c.svc, 'ulimits', k, hard !== undefined ? { soft: Number(soft), hard: Number(hard) } : Number(soft));
	}),
	O('--blkio-weight', true, (c, v) => mapSet(c.svc, 'blkio_config', 'weight', Number(v))),
	O('--privileged', false, (c, v) => boolVal(v) && (c.svc.privileged = true)),
	O('--cap-add', true, (c, v) => listPush(c.svc, 'cap_add', v)),
	O('--cap-drop', true, (c, v) => listPush(c.svc, 'cap_drop', v)),
	O('--security-opt', true, (c, v) => listPush(c.svc, 'security_opt', v)),
	O('--device', true, (c, v) => listPush(c.svc, 'devices', v)),
	O('--device-cgroup-rule', true, (c, v) => listPush(c.svc, 'device_cgroup_rules', v)),
	O('--gpus', true, (c, v) => {
		c.svc.gpus = v === 'all' ? 'all' : v;
		c.notes.push({ level: 'info', text: '--gpus 는 compose 2.30 이상의 gpus 항목으로 옮겼습니다' });
	}),
	O('--read-only', false, (c, v) => boolVal(v) && (c.svc.read_only = true)),
	O('--init', false, (c, v) => boolVal(v) && (c.svc.init = true)),
	O('--pid', true, (c, v) => (c.svc.pid = v)),
	O('--ipc', true, (c, v) => (c.svc.ipc = v)),
	O('--uts', true, (c, v) => (c.svc.uts = v)),
	O('--userns', true, (c, v) => (c.svc.userns_mode = v)),
	O('--cgroupns', true, (c, v) => (c.svc.cgroup = v)),
	O('--cgroup-parent', true, (c, v) => (c.svc.cgroup_parent = v)),
	O('--group-add', true, (c, v) => listPush(c.svc, 'group_add', v)),
	O('--sysctl', true, (c, v) => {
		const [k, val] = splitKV(v);
		mapSet(c.svc, 'sysctls', k, val ?? '');
	}),
	O('--stop-signal', true, (c, v) => (c.svc.stop_signal = v)),
	O('--stop-timeout', true, (c, v) => (c.svc.stop_grace_period = `${v}s`)),
	O('--platform', true, (c, v) => (c.svc.platform = v)),
	O('--pull', true, (c, v) => (c.svc.pull_policy = v)),
	O('--runtime', true, (c, v) => (c.svc.runtime = v)),
	O('--isolation', true, (c, v) => (c.svc.isolation = v)),
	O('--storage-opt', true, (c, v) => {
		const [k, val] = splitKV(v);
		mapSet(c.svc, 'storage_opt', k, val ?? '');
	}),
	O('--health-cmd', true, (c, v) => (health(c).test = ['CMD-SHELL', esc(v)])),
	O('--health-interval', true, (c, v) => (health(c).interval = v)),
	O('--health-timeout', true, (c, v) => (health(c).timeout = v)),
	O('--health-retries', true, (c, v) => (health(c).retries = Number(v))),
	O('--health-start-period', true, (c, v) => (health(c).start_period = v)),
	O('--health-start-interval', true, (c, v) => (health(c).start_interval = v)),
	O('--no-healthcheck', false, (c, v) => boolVal(v) && (c.svc.healthcheck = { disable: true })),
	O('--link', true, (c, v) => {
		listPush(c.svc, 'links', v);
		c.notes.push({ level: 'info', text: '--link 는 오래된 방식입니다. compose 에서는 같은 네트워크의 서비스 이름으로 찾을 수 있습니다' });
	}),
	O('--volumes-from', true, (c, v) => {
		listPush(c.svc, 'volumes_from', `container:${v}`);
		if (/:ro$/.test(v)) c.notes.push({ level: 'warn', text: ROFROM });
	}),
	O('--cidfile --detach-keys', true, () => {}),
	O('-a --attach', true, () => {}),
	O('--sig-proxy', false, () => {}),
	O('-q --quiet', false, () => {})
];
const OPT_MAP = new Map<string, Opt>();
for (const o of OPTS) for (const n of o.names) OPT_MAP.set(n, o);

function serviceName(image: string, used: Set<string>, container?: string): string {
	let base =
		container ??
		image
			.replace(/@.*$/, '')
			.split('/')
			.pop()!
			.replace(/:[^:]*$/, '');
	base = base.toLowerCase().replace(/[^a-z0-9_.-]/g, '-').replace(/^[^a-z0-9]+/, '') || 'app';
	let n = base;
	for (let i = 2; used.has(n); i++) n = `${base}-${i}`;
	used.add(n);
	return n;
}

/** docker run 명령 하나 → compose 서비스 */
function runToService(tokens: string[], used: Set<string>, top: { networks: Set<string>; volumes: Set<string>; extNet: string[] }): Service {
	let i = 0;
	if (tokens[i] === 'sudo') i++;
	if (tokens[i] === 'docker' || tokens[i] === 'podman') i++;
	if (tokens[i] === 'container') i++;
	if (tokens[i] !== 'run' && tokens[i] !== 'create') throw new DockerError(`docker run 명령이 아닙니다: ${tokens.slice(0, 3).join(' ')}`);
	i++;
	const ctx: Ctx = { svc: {}, notes: [], pendingNet: [], ...top };
	let image: string | null = null;
	for (; i < tokens.length; i++) {
		const t = tokens[i];
		if (t === '--') {
			i++;
			break;
		}
		if (!t.startsWith('-') || t === '-') {
			image = t;
			i++;
			break;
		}
		if (t.startsWith('--')) {
			const eq = t.indexOf('=');
			const name = eq < 0 ? t : t.slice(0, eq);
			const opt = OPT_MAP.get(name);
			if (!opt) {
				// 값을 받는 옵션인지 알 수 없어 그 낱말만 건너뛴다
				ctx.notes.push({ level: 'warn', text: `${name} 옵션은 모르는 옵션이라 건너뛰었습니다` });
				continue;
			}
			let v = '';
			if (eq >= 0) v = t.slice(eq + 1);
			else if (opt.value) {
				if (i + 1 >= tokens.length) throw new DockerError(`${name} 에 값이 없습니다`);
				v = tokens[++i];
			}
			opt.apply(ctx, v);
			continue;
		}
		// 짧은 옵션 묶음: -itd, -dp 80:80, -eFOO=bar
		for (let j = 1; j < t.length; j++) {
			const name = '-' + t[j];
			const opt = OPT_MAP.get(name);
			if (!opt) {
				ctx.notes.push({ level: 'warn', text: `${name} 옵션은 모르는 옵션이라 건너뛰었습니다` });
				continue;
			}
			if (opt.value) {
				let v = t.slice(j + 1);
				if (v.startsWith('=')) v = v.slice(1);
				if (!v) {
					if (i + 1 >= tokens.length) throw new DockerError(`${name} 에 값이 없습니다`);
					v = tokens[++i];
				}
				opt.apply(ctx, v);
				break;
			}
			opt.apply(ctx, '');
		}
	}
	if (!image) throw new DockerError('이미지 이름을 찾지 못했습니다');
	for (const [k, v, list] of ctx.pendingNet) applyNetAttr(ctx, k, v, list);
	const args = tokens.slice(i);
	const svc: Obj = { image };
	if (args.length) ctx.svc.command = args.map(esc);
	// 보기 좋은 순서로
	const order = ['container_name', 'entrypoint', 'command', 'restart', 'ports', 'expose', 'environment', 'env_file', 'volumes', 'tmpfs', 'networks', 'network_mode'];
	for (const k of order) if (k in ctx.svc) svc[k] = ctx.svc[k];
	for (const k of Object.keys(ctx.svc)) if (!(k in svc)) svc[k] = ctx.svc[k];
	if (svc.entrypoint && !svc.command) ctx.notes.push({ level: 'info', text: '--entrypoint 를 바꾸면 이미지의 기본 CMD 는 쓰이지 않습니다 (docker run 과 compose 모두 같음)' });
	const name = serviceName(image, used, typeof svc.container_name === 'string' ? svc.container_name : undefined);
	return { name, svc, notes: ctx.notes };
}

/** YAML 1.1(구버전 compose, 다른 도구)에서 문자열이 아니게 읽힐 수 있는 값은 따옴표로 */
const AMBIGUOUS = /^(?:y|Y|yes|Yes|YES|n|N|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF|null|Null|NULL|~|[-+]?(?:\d[\d_]*)?\.?\d[\d_]*(?:[eE][-+]?\d+)?|0x[\da-fA-F_]+|0o?[0-7_]+|0b[01_]+|[-+]?\d+(?::[0-5]?\d)+(?:\.\d*)?|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN)|)$/;

export function toYaml(obj: unknown): string {
	const doc = new Document(obj, { aliasDuplicateObjects: false });
	visit(doc, {
		Pair(_, pair: Pair) {
			// 포트는 항상 따옴표 (YAML 1.1 에서 "22:22" 가 60진수로 읽히는 함정)
			if (isScalar(pair.key) && (pair.key.value === 'ports' || pair.key.value === 'expose') && isSeq(pair.value))
				for (const it of pair.value.items) if (isScalar(it)) ((it.value = String(it.value)), (it.type = 'QUOTE_DOUBLE'));
		},
		Scalar(_, node: Scalar) {
			if (typeof node.value === 'string' && AMBIGUOUS.test(node.value)) node.type = 'QUOTE_DOUBLE';
		}
	});
	return doc.toString({ lineWidth: 0, indentSeq: true });
}

export type RunToComposeResult = { yaml: string; services: Service[] };

export function runToCompose(src: string): RunToComposeResult {
	const cmds = splitCommands(src).filter((c) => !/^\s*(docker\s+(network|volume)\s+create|#)/.test(c));
	if (!cmds.length) throw new DockerError('docker run 명령을 넣으세요');
	const used = new Set<string>();
	const top = { networks: new Set<string>(), volumes: new Set<string>(), extNet: [] as string[] };
	const services = cmds.map((c) => runToService(shellSplit(c), used, top));
	const out: Obj = { services: Object.fromEntries(services.map((s) => [s.name, s.svc])) };
	if (top.volumes.size) out.volumes = Object.fromEntries([...top.volumes].map((v) => [v, { name: v }]));
	if (top.networks.size) out.networks = Object.fromEntries([...top.networks].map((n) => [n, { external: true }]));
	return { yaml: toYaml(out), services };
}

// ── compose → docker run ──

/** 쉘에 넣을 값. compose 변수(${X})는 쉘에서도 펼쳐지도록 큰따옴표로, $$ 는 글자 $ 로 */
export function shellValue(s: string): string {
	if (!/\$/.test(s)) return shellQuote(s);
	let out = '"';
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (c === '$' && s[i + 1] === '$') {
			out += '\\$';
			i++;
		} else if (c === '$') out += '$';
		else if ('"\\`'.includes(c)) out += '\\' + c;
		else out += c;
	}
	return out + '"';
}

function durationSeconds(d: string | number): number | null {
	if (typeof d === 'number') return d;
	let total = 0;
	const re = /(\d+(?:\.\d+)?)(h|m(?!s)|s|ms|us|µs|ns)/g;
	let m: RegExpExecArray | null;
	let matched = '';
	while ((m = re.exec(d))) {
		matched += m[0];
		const n = parseFloat(m[1]);
		total += m[2] === 'h' ? n * 3600 : m[2] === 'm' ? n * 60 : m[2] === 's' ? n : m[2] === 'ms' ? n / 1000 : n / 1e6;
	}
	return matched === d ? total : null;
}

/** compose 파일 기준 상대 경로 → 그 폴더에서 실행한다고 보고 $(pwd) 기준으로 */
const relHost = (p: string) => (p === '.' || p === './' ? '$(pwd)' : '$(pwd)/' + p.replace(/^\.\//, '').replace(/\/$/, ''));
const asList = (v: unknown): unknown[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
function kvList(v: unknown, sep = '='): string[] {
	if (v == null) return [];
	if (Array.isArray(v)) return v.map(String);
	return Object.entries(v as Obj).map(([k, val]) => (val === null || val === undefined ? k : `${k}${sep}${val === true ? 'true' : val === false ? 'false' : val}`));
}
function cmdTokens(v: unknown): string[] {
	if (v == null) return [];
	if (Array.isArray(v)) return v.map(String);
	return shellSplit(String(v));
}

export type ComposeToRunResult = { script: string; notes: Note[] };

export function composeToRun(src: string, project = 'app'): ComposeToRunResult {
	let doc: Obj;
	try {
		doc = parseYaml(src, { merge: true }) as Obj;
	} catch (e) {
		throw new DockerError('YAML 을 읽을 수 없습니다: ' + (e as Error).message.split('\n')[0]);
	}
	if (!doc || typeof doc !== 'object' || !doc.services || typeof doc.services !== 'object') throw new DockerError('services: 가 없습니다');
	if (typeof doc.name === 'string') project = doc.name;
	const notes: Note[] = [];
	const services = doc.services as Record<string, Obj>;
	const containerOf = (svc: string) => String(services[svc]?.container_name ?? `${project}-${svc}-1`);
	const topNets = (doc.networks ?? {}) as Record<string, Obj | null>;
	const topVols = (doc.volumes ?? {}) as Record<string, Obj | null>;
	const topSecrets = (doc.secrets ?? {}) as Record<string, Obj | null>;
	const netName = (n: string) => {
		const d = topNets[n];
		if (d?.name) return String(d.name);
		if (d?.external) return n;
		return `${project}_${n}`;
	};
	const volName = (v: string) => {
		const d = topVols[v];
		if (d?.name) return String(d.name);
		if (d?.external) return v;
		return `${project}_${v}`;
	};

	// depends_on 순서대로
	const order: string[] = [];
	const visiting = new Set<string>();
	const deps = (s: Obj) => (Array.isArray(s.depends_on) ? (s.depends_on as string[]) : Object.keys((s.depends_on as Obj) ?? {}));
	const visitSvc = (n: string) => {
		if (order.includes(n) || visiting.has(n)) return;
		visiting.add(n);
		for (const d of deps(services[n] ?? {})) if (services[d]) visitSvc(d);
		order.push(n);
	};
	Object.keys(services).forEach(visitSvc);

	const lines: string[] = [];
	const createdNets = new Set<string>();
	const needDefault = order.some((n) => !services[n].network_mode && !services[n].networks);
	if (needDefault) {
		lines.push(`docker network create ${project}_default`);
		createdNets.add('default');
	}
	for (const [n, d] of Object.entries(topNets)) {
		if (d?.external) continue;
		const usedBy = order.some((s) => {
			const nets = services[s].networks;
			return Array.isArray(nets) ? nets.includes(n) : nets && n in (nets as Obj);
		});
		if (!usedBy || createdNets.has(n)) continue;
		const flags: string[] = [];
		if (d?.driver) flags.push(`--driver ${shellQuote(String(d.driver))}`);
		if (d?.internal) flags.push('--internal');
		lines.push(`docker network create ${flags.join(' ')}${flags.length ? ' ' : ''}${shellQuote(netName(n))}`);
		createdNets.add(n);
	}
	if (lines.length) lines.push('');

	for (const name of order) {
		const s = services[name];
		const a: string[] = [];
		const warn = (t: string) => notes.push({ level: 'warn', text: `${name}: ${t}` });
		const info = (t: string) => notes.push({ level: 'info', text: `${name}: ${t}` });
		let image = s.image as string | undefined;
		if (s.build) {
			const b = s.build as Obj | string;
			const context = typeof b === 'string' ? b : String(b.context ?? '.');
			image ??= `${project}-${name}`;
			const df = typeof b === 'object' && b.dockerfile ? ` -f ${shellQuote(String(b.dockerfile))}` : '';
			lines.push(`docker build -t ${shellQuote(image)}${df} ${shellQuote(context)}`);
		}
		if (!image) {
			warn('image 도 build 도 없습니다');
			continue;
		}
		a.push('-d');
		a.push(`--name ${shellQuote(String(s.container_name ?? `${project}-${name}-1`))}`);
		// 네트워크
		// service:x 는 그 서비스의 컨테이너 이름(container_name 또는 <프로젝트>-x-1)으로
		if (s.network_mode) a.push(`--network ${shellQuote(String(s.network_mode).replace(/^service:(.*)$/, (_, x) => `container:${containerOf(x)}`))}`);
		else {
			const nets = s.networks ?? { default: null };
			const entries = (Array.isArray(nets) ? nets.map((n) => [String(n), null]) : Object.entries(nets as Obj)).map(([k, v]) => ({
				key: String(k),
				full: k === 'default' ? `${project}_default` : netName(String(k)),
				cfg: v as Obj | null
			}));
			// compose 는 priority 큰 순, 같으면 이름 순으로 붙인다 (첫 번째가 기본 네트워크)
			// 이름은 compose 파일의 키로 비교한다 (실제 docker compose 로 확인: name: 으로 바꾼 이름이 아님)
			entries.sort((x, y) => Number(y.cfg?.priority ?? 0) - Number(x.cfg?.priority ?? 0) || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
			if (entries.length === 1) {
				const { full, cfg } = entries[0];
				a.push(`--network ${shellQuote(full)}`);
				// compose 는 서비스 이름을 네트워크 별칭으로 등록한다
				a.push(`--network-alias ${shellQuote(name)}`);
				for (const al of asList(cfg?.aliases)) a.push(`--network-alias ${shellQuote(String(al))}`);
				if (cfg?.ipv4_address) a.push(`--ip ${shellQuote(String(cfg.ipv4_address))}`);
				if (cfg?.ipv6_address) a.push(`--ip6 ${shellQuote(String(cfg.ipv6_address))}`);
			} else {
				// 여러 네트워크: docker 25 이상의 --network name=…,alias=… 형식이어야 네트워크별 별칭이 맞게 붙는다
				for (const { full, cfg } of entries) {
					const kv = [`name=${full}`, `alias=${name}`, ...asList(cfg?.aliases).map((al) => `alias=${al}`)];
					if (cfg?.ipv4_address) kv.push(`ip=${cfg.ipv4_address}`);
					if (cfg?.ipv6_address) kv.push(`ip6=${cfg.ipv6_address}`);
					a.push(`--network ${shellQuote(kv.join(','))}`);
				}
				info('네트워크가 여러 개라 docker 25 이상에서 쓰는 --network name=…,alias=… 형식으로 적었습니다');
			}
		}
		if (s.hostname) a.push(`--hostname ${shellQuote(String(s.hostname))}`);
		if (s.domainname) a.push(`--domainname ${shellQuote(String(s.domainname))}`);
		if (s.restart) a.push(`--restart ${shellQuote(String(s.restart))}`);
		for (const p of asList(s.ports)) {
			if (typeof p === 'object' && p) {
				const o = p as Obj;
				const host = o.host_ip ? `${o.host_ip}:` : '';
				const pub = o.published != null ? `${o.published}:` : host ? ':' : '';
				a.push(`-p ${shellQuote(`${host}${pub}${o.target}${o.protocol && o.protocol !== 'tcp' ? '/' + o.protocol : ''}`)}`);
			} else a.push(`-p ${shellQuote(String(p))}`);
		}
		for (const e of asList(s.expose)) a.push(`--expose ${shellQuote(String(e))}`);
		for (const f of asList(s.env_file)) {
			const path = typeof f === 'object' && f ? String((f as Obj).path) : String(f);
			a.push(`--env-file ${shellQuote(path)}`);
		}
		for (const e of kvList(s.environment)) a.push(`-e ${shellValue(e)}`);
		for (const l of kvList(s.labels)) a.push(`--label ${shellValue(l)}`);
		for (const f of asList(s.label_file)) a.push(`--label-file ${shellQuote(String(f))}`);
		for (const l of kvList(s.annotations)) a.push(`--annotation ${shellValue(l)}`);
		for (const v of asList(s.volumes)) {
			if (typeof v === 'string') {
				const parts = v.split(':');
				if (parts.length >= 2 && !/^[./~$]/.test(parts[0]) && !parts[0].includes('/') && parts[0] in topVols) parts[0] = volName(parts[0]);
				const rel = parts.length >= 2 && /^\.\.?(\/|$)/.test(parts[0]);
				if (rel) parts[0] = relHost(parts[0]);
				const out = parts.join(':');
				a.push(`-v ${rel ? `"${out.replace(/(["\\`])/g, '\\$1')}"` : shellValue(out)}`);
			} else if (v && typeof v === 'object') {
				const o = v as Obj;
				const kv: string[] = [`type=${o.type ?? 'volume'}`];
				let src = o.source as string | undefined;
				if (src) {
					if (o.type === 'volume' || !o.type) src = volName(src);
					else if (o.type === 'bind' && /^\.\.?(\/|$)/.test(src)) src = relHost(src);
					kv.push(`source=${src}`);
				}
				kv.push(`target=${o.target}`);
				if (o.read_only) kv.push('readonly');
				const bind = o.bind as Obj | undefined;
				if (bind?.propagation) kv.push(`bind-propagation=${bind.propagation}`);
				const vol = o.volume as Obj | undefined;
				if (vol?.nocopy) kv.push('volume-nocopy');
				if (vol?.subpath) kv.push(`volume-subpath=${vol.subpath}`);
				const tm = o.tmpfs as Obj | undefined;
				if (tm?.size != null) kv.push(`tmpfs-size=${tm.size}`);
				if (tm?.mode != null) kv.push(`tmpfs-mode=${Number(tm.mode).toString(8)}`);
				const m = kv.join(',');
				a.push(`--mount ${m.includes('$(pwd)') ? `"${m}"` : shellQuote(m)}`);
			}
		}
		for (const t of asList(s.tmpfs)) a.push(`--tmpfs ${shellQuote(String(t))}`);
		// volumes_from: 서비스 이름[:ro] 또는 container:이름[:ro]
		for (const vf of asList(s.volumes_from)) {
			const v = String(vf);
			if (/:ro$/.test(v)) info('volumes_from 의 :ro 를 docker compose(5.6 기준)는 무시하지만 docker run 은 지켜 읽기 전용으로 붙입니다. compose 로 돌릴 때와 달리 쓰기가 막힙니다');
			a.push(`--volumes-from ${shellQuote(v.startsWith('container:') ? v.slice(10) : v.replace(/^[^:]+/, (x) => containerOf(x)))}`);
		}
		if (s.working_dir) a.push(`-w ${shellQuote(String(s.working_dir))}`);
		if (s.user != null) a.push(`-u ${shellQuote(String(s.user))}`);
		for (const h of Array.isArray(s.extra_hosts) ? (s.extra_hosts as string[]) : kvList(s.extra_hosts, ':')) a.push(`--add-host ${shellQuote(String(h))}`);
		for (const d of asList(s.dns)) a.push(`--dns ${shellQuote(String(d))}`);
		for (const d of asList(s.dns_search)) a.push(`--dns-search ${shellQuote(String(d))}`);
		for (const d of asList(s.dns_opt)) a.push(`--dns-option ${shellQuote(String(d))}`);
		if (s.tty) a.push('-t');
		if (s.stdin_open) a.push('-i');
		if (s.privileged) a.push('--privileged');
		if (s.read_only) a.push('--read-only');
		if (s.init) a.push('--init');
		for (const c of asList(s.cap_add)) a.push(`--cap-add ${shellQuote(String(c))}`);
		for (const c of asList(s.cap_drop)) a.push(`--cap-drop ${shellQuote(String(c))}`);
		for (const c of asList(s.security_opt)) a.push(`--security-opt ${shellQuote(String(c))}`);
		for (const d of asList(s.devices)) a.push(`--device ${shellQuote(typeof d === 'object' && d ? `${(d as Obj).source}:${(d as Obj).target ?? (d as Obj).source}${(d as Obj).permissions ? ':' + (d as Obj).permissions : ''}` : String(d))}`);
		for (const g of asList(s.group_add)) a.push(`--group-add ${shellQuote(String(g))}`);
		for (const k of kvList(s.sysctls)) a.push(`--sysctl ${shellQuote(k)}`);
		if (s.ulimits) {
			for (const [k, v] of Object.entries(s.ulimits as Obj)) {
				const o = v as Obj | number;
				a.push(`--ulimit ${shellQuote(typeof o === 'object' ? `${k}=${o.soft}:${o.hard}` : `${k}=${o}`)}`);
			}
		}
		// 자원
		const deploy = (s.deploy ?? {}) as Obj;
		const res = (deploy.resources ?? {}) as Obj;
		const lim = (res.limits ?? {}) as Obj;
		const rsv = (res.reservations ?? {}) as Obj;
		const mem = s.mem_limit ?? lim.memory;
		if (mem != null) a.push(`--memory ${shellQuote(String(mem))}`);
		const memRes = s.mem_reservation ?? rsv.memory;
		if (memRes != null) a.push(`--memory-reservation ${shellQuote(String(memRes))}`);
		if (s.memswap_limit != null) a.push(`--memory-swap ${shellQuote(String(s.memswap_limit))}`);
		if (s.mem_swappiness != null) a.push(`--memory-swappiness ${s.mem_swappiness}`);
		const cpus = s.cpus ?? lim.cpus;
		if (cpus != null) a.push(`--cpus ${shellQuote(String(cpus))}`);
		if (s.cpu_shares != null) a.push(`--cpu-shares ${s.cpu_shares}`);
		if (s.cpu_period != null) a.push(`--cpu-period ${s.cpu_period}`);
		if (s.cpu_quota != null) a.push(`--cpu-quota ${s.cpu_quota}`);
		if (s.cpuset != null) a.push(`--cpuset-cpus ${shellQuote(String(s.cpuset))}`);
		const pids = s.pids_limit ?? lim.pids;
		if (pids != null) a.push(`--pids-limit ${pids}`);
		if (s.shm_size != null) a.push(`--shm-size ${shellQuote(String(s.shm_size))}`);
		if (s.oom_kill_disable) a.push('--oom-kill-disable');
		if (s.oom_score_adj != null) a.push(`--oom-score-adj ${s.oom_score_adj}`);
		if (s.pid) a.push(`--pid ${shellQuote(String(s.pid))}`);
		if (s.ipc) a.push(`--ipc ${shellQuote(String(s.ipc))}`);
		if (s.uts) a.push(`--uts ${shellQuote(String(s.uts))}`);
		if (s.userns_mode) a.push(`--userns ${shellQuote(String(s.userns_mode))}`);
		if (s.cgroup) a.push(`--cgroupns ${shellQuote(String(s.cgroup))}`);
		if (s.cgroup_parent) a.push(`--cgroup-parent ${shellQuote(String(s.cgroup_parent))}`);
		if (s.stop_signal) a.push(`--stop-signal ${shellQuote(String(s.stop_signal))}`);
		if (s.stop_grace_period != null) {
			const sec = durationSeconds(s.stop_grace_period as string);
			if (sec !== null) a.push(`--stop-timeout ${Math.round(sec)}`);
		}
		if (s.platform) a.push(`--platform ${shellQuote(String(s.platform))}`);
		if (s.pull_policy && ['always', 'missing', 'never'].includes(String(s.pull_policy))) a.push(`--pull ${s.pull_policy}`);
		if (s.runtime) a.push(`--runtime ${shellQuote(String(s.runtime))}`);
		if (s.mac_address) a.push(`--mac-address ${shellQuote(String(s.mac_address))}`);
		if (s.gpus) a.push(`--gpus ${shellQuote(String(s.gpus === 'all' ? 'all' : s.gpus))}`);
		if (s.logging) {
			const lg = s.logging as Obj;
			if (lg.driver) a.push(`--log-driver ${shellQuote(String(lg.driver))}`);
			for (const k of kvList(lg.options)) a.push(`--log-opt ${shellQuote(k)}`);
		}
		if (s.healthcheck) {
			const h = s.healthcheck as Obj;
			const test = h.test as string | string[] | undefined;
			if (h.disable || (Array.isArray(test) && test[0] === 'NONE')) a.push('--no-healthcheck');
			else {
				if (test != null) {
					let cmd: string;
					if (typeof test === 'string') cmd = test;
					else if (test[0] === 'CMD-SHELL') cmd = String(test[1]);
					else {
						cmd = (test as string[]).slice(1).map(shellQuote).join(' ');
						info('healthcheck 의 ["CMD", ...] 형식은 docker run 에서 쉘 명령(CMD-SHELL)으로만 줄 수 있어 쉘을 거쳐 실행됩니다');
					}
					a.push(`--health-cmd ${shellValue(cmd)}`);
				}
				for (const [k, flag] of [
					['interval', 'interval'],
					['timeout', 'timeout'],
					['start_period', 'start-period'],
					['start_interval', 'start-interval']
				])
					if (h[k] != null) a.push(`--health-${flag} ${shellQuote(String(h[k]))}`);
				if (h.retries != null) a.push(`--health-retries ${h.retries}`);
			}
		}
		for (const l of asList(s.links)) a.push(`--link ${shellQuote(String(l))}`);
		// 시크릿(파일) → 읽기 전용 마운트
		for (const sec of asList(s.secrets)) {
			const sname = typeof sec === 'string' ? sec : String((sec as Obj).source);
			const target = typeof sec === 'object' && sec && (sec as Obj).target ? String((sec as Obj).target) : sname;
			const def = topSecrets[sname];
			if (def?.file) {
				const f = String(def.file);
				const host = /^\.\.?(\/|$)/.test(f) ? relHost(f) : f;
				a.push(`-v "${host}:${target.startsWith('/') ? target : '/run/secrets/' + target}:ro"`);
			} else warn(`secret ${sname} 은 파일 기반이 아니라 옮기지 못했습니다`);
		}
		// 진입점과 명령: --entrypoint 는 첫 요소만 받으므로 나머지는 명령 앞에 붙인다
		let after: string[] = [];
		if (s.entrypoint !== undefined) {
			const ep = cmdTokens(s.entrypoint);
			a.push(`--entrypoint ${ep.length ? shellValue(ep[0]) : "''"}`);
			after = ep.slice(1);
			if (after.length) info(`docker run 의 --entrypoint 는 실행 파일 하나만 받아서 나머지(${after.join(' ')})는 명령 앞에 붙였습니다. 실행 결과는 같습니다`);
		}
		after = [...after, ...cmdTokens(s.command)];
		const unsupported = ['configs', 'profiles', 'develop', 'extends', 'scale', 'post_start', 'pre_stop', 'credential_spec', 'external_links'].filter((k) => k in s);
		if (unsupported.length) warn(`${unsupported.join(', ')} 는 docker run 으로 옮길 수 없습니다`);
		if (deploy.replicas != null && Number(deploy.replicas) !== 1) warn(`deploy.replicas: ${deploy.replicas} 는 docker run 에서 컨테이너를 여러 번 띄워야 합니다`);
		if (deps(s).length) info(`depends_on(${deps(s).join(', ')}) 순서대로 실행하도록 정렬했습니다. 준비될 때까지 기다리는 condition 은 옮겨지지 않습니다`);
		lines.push(`docker run ${a.join(' \\\n  ')} \\\n  ${shellQuote(image)}${after.length ? ' ' + after.map(shellValue).join(' ') : ''}`);
		lines.push('');
	}
	const vols = Object.entries(topVols).filter(([, d]) => !d?.external);
	if (vols.length) notes.push({ level: 'info', text: `이름 있는 볼륨(${vols.map(([v]) => volName(v)).join(', ')})은 docker run 이 처음 쓸 때 자동으로 만듭니다` });
	if (Object.values(topVols).some((d) => d?.driver || d?.driver_opts)) notes.push({ level: 'warn', text: '볼륨 driver·driver_opts 는 docker volume create 로 먼저 만들어야 합니다' });
	return { script: lines.join('\n').trim() + '\n', notes };
}
