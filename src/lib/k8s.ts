/**
 * docker compose → Kubernetes 매니페스트.
 * kubeconform(공식 스키마)으로 검사하고, k3s 에 실제로 올려 파드가 Ready 가 되는지로 확인했다.
 */
import { parse as parseYaml } from 'yaml';
import { pushTo } from './utils.js';
import { toYaml, type Note } from './docker.js';
import { shellSplit } from './curl.js';

type Obj = Record<string, unknown>;
export class K8sError extends Error {}

export type K8sOptions = {
	namespace: string;
	/** 게시 포트(ports)가 있는 서비스의 Service 종류 */
	serviceType: 'ClusterIP' | 'NodePort' | 'LoadBalancer';
	/** 비밀번호처럼 보이는 환경 변수는 Secret 으로 */
	splitSecrets: boolean;
	/** 이름 있는 볼륨의 PVC 크기 */
	pvcSize: string;
	storageClass: string;
	/** 볼륨이 있는 서비스는 StatefulSet 으로 */
	statefulForVolumes: boolean;
	/** healthcheck 가 없어도 포트가 있으면 tcpSocket probe 를 넣는다 */
	defaultProbes: boolean;
};
export const K8S_DEFAULTS: K8sOptions = { namespace: '', serviceType: 'ClusterIP', splitSecrets: true, pvcSize: '1Gi', storageClass: '', statefulForVolumes: true, defaultProbes: false };

export type K8sResult = { yaml: string; docs: Obj[]; notes: Note[] };

/** compose 에서는 포트를 안 적어도 서비스 이름으로 붙지만 K8s 는 Service 가 있어야 한다 → 잘 알려진 이미지의 기본 포트 */
const WELL_KNOWN: Record<string, number[]> = {
	redis: [6379], valkey: [6379], postgres: [5432], postgis: [5432], mysql: [3306], mariadb: [3306], mongo: [27017], mongodb: [27017],
	rabbitmq: [5672], memcached: [11211], elasticsearch: [9200], opensearch: [9200], kafka: [9092], zookeeper: [2181], nginx: [80], httpd: [80],
	minio: [9000], 'mssql-server': [1433], oracle: [1521], 'oracle-free': [1521], cassandra: [9042], nats: [4222], mailhog: [1025, 8025], mailpit: [1025, 8025], keycloak: [8080], tomcat: [8080]
};
export function wellKnownPorts(image: string): number[] {
	const repo = image.replace(/@.*$/, '').replace(/:[^/:]*$/, '').split('/').pop()!.toLowerCase();
	return WELL_KNOWN[repo] ?? [];
}

const SECRET_KEY = /pass(word|wd)?|secret|token|api[_-]?key|private[_-]?key|credential|auth/i;

/** K8s 이름 규칙(RFC 1123): 소문자·숫자·-, 63자 */
export function k8sName(s: string): string {
	const n = s.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63).replace(/-+$/, '');
	return n || 'app';
}
/** 환경 변수 키를 ConfigMap/Secret 키로 쓸 수 있는가 */
const validEnvKey = (k: string) => /^[-._a-zA-Z0-9]+$/.test(k);

/** docker 메모리(512m, 1g, 1.5g, 1073741824) → K8s 수량(512Mi, 1Gi) */
export function k8sMemory(v: unknown): string | null {
	if (v == null) return null;
	const s = String(v).trim();
	const m = /^(\d+(?:\.\d+)?)\s*([bkmgt]?)b?$/i.exec(s);
	if (!m) return null;
	const n = parseFloat(m[1]);
	const pow = { '': 0, b: 0, k: 1, m: 2, g: 3, t: 4 }[m[2].toLowerCase()]!;
	const bytes = Math.round(n * 1024 ** pow);
	for (const [u, p] of [
		['Ti', 4],
		['Gi', 3],
		['Mi', 2],
		['Ki', 1]
	] as const)
		if (bytes % 1024 ** p === 0 && bytes >= 1024 ** p) return `${bytes / 1024 ** p}${u}`;
	return String(bytes);
}
/** cpus(0.5, "1.5") → K8s CPU(500m, 1500m, 2) */
export function k8sCpu(v: unknown): string | null {
	if (v == null || v === '') return null;
	const n = Number(v);
	if (!isFinite(n) || n <= 0) return null;
	return Number.isInteger(n) ? String(n) : `${Math.round(n * 1000)}m`;
}

function durationSec(d: unknown): number | null {
	if (d == null) return null;
	if (typeof d === 'number') return d;
	let total = 0;
	let matched = '';
	const re = /(\d+(?:\.\d+)?)(h|m(?!s)|s|ms|us|µs|ns)/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(String(d)))) {
		matched += m[0];
		const n = parseFloat(m[1]);
		total += m[2] === 'h' ? n * 3600 : m[2] === 'm' ? n * 60 : m[2] === 's' ? n : m[2] === 'ms' ? n / 1000 : n / 1e6;
	}
	return matched === String(d) ? total : null;
}
const secs = (d: unknown, min = 1) => {
	const v = durationSec(d);
	return v == null ? undefined : Math.max(min, Math.ceil(v));
};

type Port = { target: number; published?: number; protocol: 'TCP' | 'UDP'; name?: string };
function parsePorts(s: Obj): { ports: Port[]; published: boolean } {
	const out: Port[] = [];
	let published = false;
	for (const p of (s.ports as unknown[]) ?? []) {
		if (p && typeof p === 'object') {
			const o = p as Obj;
			const target = Number(o.target);
			if (o.published != null) published = true;
			const pub = o.published != null ? Number(String(o.published).split('-')[0]) : undefined;
			out.push({ target, published: pub, protocol: String(o.protocol ?? 'tcp').toUpperCase() === 'UDP' ? 'UDP' : 'TCP' });
			continue;
		}
		const str = String(p);
		const [main, proto] = str.split('/');
		const parts = main.split(':');
		const tgt = parts[parts.length - 1];
		const pub = parts.length >= 2 ? parts[parts.length - 2] : undefined;
		if (pub) published = true;
		// 범위 3000-3005 → 각각
		const [a, b] = tgt.split('-').map(Number);
		const [pa] = (pub ?? '').split('-').map(Number);
		for (let t = a; t <= (b || a); t++) out.push({ target: t, published: pub ? pa + (t - a) : undefined, protocol: proto?.toLowerCase() === 'udp' ? 'UDP' : 'TCP' });
	}
	for (const e of (s.expose as unknown[]) ?? []) {
		const [p, proto] = String(e).split('/');
		const [a, b] = p.split('-').map(Number);
		for (let t = a; t <= (b || a); t++) if (!out.some((x) => x.target === t)) out.push({ target: t, protocol: proto?.toLowerCase() === 'udp' ? 'UDP' : 'TCP' });
	}
	// 같은 포트·프로토콜은 하나로
	const seen = new Set<string>();
	return { ports: out.filter((x) => (seen.has(`${x.target}/${x.protocol}`) ? false : (seen.add(`${x.target}/${x.protocol}`), true))), published };
}

function envMap(v: unknown): [string, string | null][] {
	if (v == null) return [];
	if (Array.isArray(v))
		return v.map((x) => {
			const s = String(x);
			const i = s.indexOf('=');
			return i < 0 ? [s, null] : [s.slice(0, i), s.slice(i + 1)];
		});
	return Object.entries(v as Obj).map(([k, x]) => [k, x == null ? null : typeof x === 'boolean' ? String(x) : String(x)]);
}
const cmdList = (v: unknown): string[] | null => (v == null ? null : Array.isArray(v) ? v.map(String) : shellSplit(String(v)));
/** compose 의 $$ 는 글자 $. K8s 는 $(VAR) 만 펼치므로 $ 는 그대로 둔다 */
const unescapeDollar = (s: string) => s.replace(/\$\$/g, '$');

function probeFrom(hc: Obj, ports: Port[]): Obj | null {
	const test = hc.test;
	if (hc.disable || (Array.isArray(test) && test[0] === 'NONE')) return null;
	let cmd: string[] | null = null;
	let shellCmd: string | null = null;
	if (typeof test === 'string') shellCmd = test;
	else if (Array.isArray(test)) {
		if (test[0] === 'CMD-SHELL') shellCmd = String(test[1]);
		else if (test[0] === 'CMD') cmd = test.slice(1).map(String);
	}
	const probe: Obj = {};
	// curl/wget http://localhost:PORT/path 이면 httpGet 으로 (컨테이너에 curl 이 없어도 된다)
	const text = shellCmd ?? cmd?.join(' ') ?? '';
	const m = /\b(?:curl|wget)\b[^|;&]*?https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::(\d+))?(\/[^\s'"|;&]*)?/.exec(text);
	if (m && !/\|\||&&|;/.test(text.replace(/\|\|\s*exit\s+1\s*$/, ''))) {
		probe.httpGet = { path: m[2] ?? '/', port: m[1] ? Number(m[1]) : (ports[0]?.target ?? 80) };
	} else if (shellCmd != null) probe.exec = { command: ['sh', '-c', unescapeDollar(shellCmd)] };
	else if (cmd) probe.exec = { command: cmd.map(unescapeDollar) };
	else return null;
	const period = secs(hc.interval);
	const timeout = secs(hc.timeout);
	if (period) probe.periodSeconds = period;
	if (timeout) probe.timeoutSeconds = timeout;
	if (hc.retries != null) probe.failureThreshold = Number(hc.retries);
	return probe;
}

export function composeToK8s(src: string, opt: K8sOptions = K8S_DEFAULTS): K8sResult {
	let doc: Obj;
	try {
		doc = parseYaml(src, { merge: true }) as Obj;
	} catch (e) {
		throw new K8sError('YAML 을 읽을 수 없습니다: ' + (e as Error).message.split('\n')[0]);
	}
	if (!doc || typeof doc !== 'object' || !doc.services || typeof doc.services !== 'object') throw new K8sError('services: 가 없습니다');
	const notes: Note[] = [];
	const docs: Obj[] = [];
	const ns = opt.namespace.trim() ? k8sName(opt.namespace) : '';
	const meta = (name: string, labels?: Obj): Obj => ({ name, ...(ns ? { namespace: ns } : {}), ...(labels ? { labels } : {}) });
	const topVols = (doc.volumes ?? {}) as Record<string, Obj | null>;
	const topSecrets = (doc.secrets ?? {}) as Record<string, Obj | null>;
	const topConfigs = (doc.configs ?? {}) as Record<string, Obj | null>;
	const services = doc.services as Record<string, Obj>;
	if (ns) docs.push({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: ns } });
	const pvcMade = new Set<string>();
	const secretMade = new Set<string>();
	const configMade = new Set<string>();
	const usedNames = new Map<string, string>();

	for (const [rawName, s] of Object.entries(services)) {
		const name = k8sName(rawName);
		if (usedNames.has(name)) throw new K8sError(`서비스 이름 ${rawName} 과 ${usedNames.get(name)} 이 K8s 이름으로 같아집니다`);
		usedNames.set(name, rawName);
		if (name !== rawName) notes.push({ level: 'info', text: `${rawName}: K8s 이름 규칙에 맞게 ${name} 으로 바꿨습니다 (다른 서비스가 ${rawName} 으로 찾고 있으면 주소를 고치세요)` });
		const warn = (t: string) => notes.push({ level: 'warn', text: `${rawName}: ${t}` });
		const info = (t: string) => notes.push({ level: 'info', text: `${rawName}: ${t}` });
		const labels = { 'app.kubernetes.io/name': name };
		let image = s.image as string | undefined;
		if (!image && s.build) {
			image = `REGISTRY/${name}:TAG`;
			warn('build 로 만드는 이미지는 레지스트리에 올린 뒤 image 를 바꾸세요');
		}
		if (!image) {
			warn('image 가 없어 건너뜁니다');
			continue;
		}
		const c: Obj = { name, image };
		if (s.pull_policy) {
			const pp = String(s.pull_policy);
			const map: Record<string, string> = { always: 'Always', never: 'Never', missing: 'IfNotPresent', if_not_present: 'IfNotPresent' };
			if (map[pp]) c.imagePullPolicy = map[pp];
		}
		const ep = cmdList(s.entrypoint);
		const cmd = cmdList(s.command);
		// compose entrypoint = K8s command, compose command = K8s args
		if (ep) c.command = ep.filter((x, i) => !(ep.length === 1 && i === 0 && x === '')).map(unescapeDollar);
		if (cmd) c.args = cmd.map(unescapeDollar);
		if (s.working_dir) c.workingDir = String(s.working_dir);
		const parsed = parsePorts(s);
		const { published } = parsed;
		let ports = parsed.ports;
		if (!ports.length && s.network_mode !== 'host') {
			const guess = wellKnownPorts(image);
			if (guess.length) {
				ports = guess.map((t) => ({ target: t, protocol: 'TCP' as const }));
				info(`ports 가 없지만 ${image} 의 기본 포트(${guess.join(', ')})로 Service 를 만들었습니다. compose 처럼 다른 서비스가 ${name}:${guess[0]} 으로 붙을 수 있습니다`);
			} else warn('ports/expose 가 없어 Service 를 만들지 않았습니다. 다른 서비스가 이 서비스로 접속한다면 expose 에 포트를 적으세요');
		}
		if (ports.length) c.ports = ports.map((p) => ({ containerPort: p.target, ...(p.protocol === 'UDP' ? { protocol: 'UDP' } : {}) }));

		// 환경 변수 → ConfigMap / Secret
		const env = envMap(s.environment);
		const plain: Record<string, string> = {};
		const secret: Record<string, string> = {};
		const direct: Obj[] = [];
		for (const [k, v] of env) {
			if (v == null) {
				warn(`환경 변수 ${k} 는 값이 없어(호스트에서 가져오는 값) 직접 채워야 합니다`);
				direct.push({ name: k, value: '' });
				continue;
			}
			const val = unescapeDollar(v);
			if (/\$\{?[A-Za-z_]/.test(v.replace(/\$\$/g, ''))) warn(`환경 변수 ${k} 의 \${…} 는 compose 가 .env 에서 채우던 값입니다. 실제 값으로 바꾸세요`);
			if (!validEnvKey(k)) direct.push({ name: k, value: val });
			else if (opt.splitSecrets && SECRET_KEY.test(k)) secret[k] = val;
			else plain[k] = val;
		}
		const envFrom: Obj[] = [];
		if (Object.keys(plain).length) {
			docs.push({ apiVersion: 'v1', kind: 'ConfigMap', metadata: meta(`${name}-env`, labels), data: plain });
			envFrom.push({ configMapRef: { name: `${name}-env` } });
		}
		if (Object.keys(secret).length) {
			docs.push({ apiVersion: 'v1', kind: 'Secret', metadata: meta(`${name}-secret`, labels), type: 'Opaque', stringData: secret });
			envFrom.push({ secretRef: { name: `${name}-secret` } });
			info(`${Object.keys(secret).join(', ')} 는 Secret 으로 뺐습니다. 실제 값은 저장소에 올리지 말고 Sealed Secrets·External Secrets 등을 쓰세요`);
		}
		if (envFrom.length) c.envFrom = envFrom;
		if (direct.length) c.env = direct;
		if (s.env_file) warn(`env_file(${[s.env_file].flat().map((f) => (typeof f === 'object' ? (f as Obj).path : f)).join(', ')})은 kubectl create configmap ${name}-envfile --from-env-file=… 로 만들어 envFrom 에 더하세요`);

		// 자원
		const deploy = (s.deploy ?? {}) as Obj;
		const res = (deploy.resources ?? {}) as Obj;
		const lim = (res.limits ?? {}) as Obj;
		const rsv = (res.reservations ?? {}) as Obj;
		const limits: Obj = {};
		const requests: Obj = {};
		const memL = k8sMemory(s.mem_limit ?? lim.memory);
		const memR = k8sMemory(s.mem_reservation ?? rsv.memory);
		const cpuL = k8sCpu(s.cpus ?? lim.cpus);
		const cpuR = k8sCpu(rsv.cpus);
		if (memL) limits.memory = memL;
		if (cpuL) limits.cpu = cpuL;
		if (memR) requests.memory = memR;
		if (cpuR) requests.cpu = cpuR;
		// requests 가 없으면 limits 와 같게 잡힌다(K8s 기본). 메모리는 같게 두는 것이 안전
		if (memL && !memR) requests.memory = memL;
		if (Object.keys(limits).length || Object.keys(requests).length) c.resources = { ...(Object.keys(requests).length ? { requests } : {}), ...(Object.keys(limits).length ? { limits } : {}) };
		else info('resources 가 없습니다. requests/limits 를 정하지 않으면 노드 자원을 마음대로 쓰고, 먼저 쫓겨납니다(BestEffort)');
		if (s.pids_limit ?? lim.pids) info('pids_limit 는 K8s 에서 노드(kubelet) 설정이라 옮기지 않았습니다');

		// probe
		const hc = s.healthcheck as Obj | undefined;
		if (hc) {
			const p = probeFrom(hc, ports);
			if (p) {
				const startup = secs(hc.start_period, 0);
				c.readinessProbe = p;
				c.livenessProbe = { ...p, failureThreshold: Math.max(Number(p.failureThreshold ?? 3), 3) };
				if (startup) c.startupProbe = { ...p, periodSeconds: 5, failureThreshold: Math.ceil(startup / 5) + 1 };
				if ((p as Obj).exec) info('healthcheck 를 exec probe 로 옮겼습니다. HTTP 서버라면 httpGet probe 가 가볍습니다');
			}
		} else if (opt.defaultProbes && ports.length) {
			const tcp = ports.find((p) => p.protocol === 'TCP');
			if (tcp) {
				c.readinessProbe = { tcpSocket: { port: tcp.target }, periodSeconds: 10 };
				c.livenessProbe = { tcpSocket: { port: tcp.target }, periodSeconds: 20, failureThreshold: 3 };
			}
		}

		// 보안
		const sc: Obj = {};
		if (s.user != null) {
			const [u, g] = String(s.user).split(':');
			if (/^\d+$/.test(u)) sc.runAsUser = Number(u);
			else warn(`user: ${s.user} 처럼 이름으로 된 사용자는 K8s 에서 runAsUser(숫자)로 바꿔야 합니다`);
			if (g && /^\d+$/.test(g)) sc.runAsGroup = Number(g);
		}
		if (s.read_only) sc.readOnlyRootFilesystem = true;
		if (s.privileged) sc.privileged = true;
		const capAdd = (s.cap_add as string[]) ?? [];
		const capDrop = (s.cap_drop as string[]) ?? [];
		if (capAdd.length || capDrop.length) sc.capabilities = { ...(capAdd.length ? { add: capAdd.map((x) => x.replace(/^CAP_/, '')) } : {}), ...(capDrop.length ? { drop: capDrop.map((x) => x.replace(/^CAP_/, '')) } : {}) };
		if (((s.security_opt as string[]) ?? []).some((x) => /no-new-privileges(:true)?$/.test(x))) {
			if (s.privileged) warn('privileged 와 no-new-privileges 는 K8s 에서 함께 쓸 수 없어 allowPrivilegeEscalation 은 넣지 않았습니다');
			else sc.allowPrivilegeEscalation = false;
		}
		if (Object.keys(sc).length) c.securityContext = sc;
		if (s.stdin_open) c.stdin = true;
		if (s.tty) c.tty = true;

		// 볼륨
		const volumes: Obj[] = [];
		const mounts: Obj[] = [];
		const claimTemplates: Obj[] = [];
		const pvcFor: string[] = [];
		const volName = (base: string) => {
			let n = k8sName(base).slice(0, 50);
			for (let i = 2; volumes.some((v) => v.name === n) || claimTemplates.some((t) => (t.metadata as Obj).name === n); i++) n = `${k8sName(base).slice(0, 48)}-${i}`;
			return n;
		};
		let hasVolume = false;
		for (const v of (s.volumes as unknown[]) ?? []) {
			let type: string, source: string | undefined, target: string, ro = false;
			if (typeof v === 'string') {
				const parts = v.split(':');
				if (parts.length === 1) {
					type = 'volume';
					target = parts[0];
				} else {
					source = parts[0];
					target = parts[1];
					ro = (parts[2] ?? '').split(',').includes('ro');
					type = /^[./~]/.test(source) || source.includes('/') ? 'bind' : 'volume';
				}
			} else {
				const o = v as Obj;
				type = String(o.type ?? 'volume');
				source = o.source as string | undefined;
				target = String(o.target);
				ro = !!o.read_only;
			}
			if (type === 'volume' && source) {
				hasVolume = true;
				const def = topVols[source];
				const claim = k8sName(String(def?.name ?? source));
				const vn = volName(source);
				mounts.push({ name: vn, mountPath: target, ...(ro ? { readOnly: true } : {}) });
				pvcFor.push(claim);
				if (opt.statefulForVolumes) {
					claimTemplates.push({ metadata: { name: vn }, spec: { accessModes: ['ReadWriteOnce'], ...(opt.storageClass ? { storageClassName: opt.storageClass } : {}), resources: { requests: { storage: opt.pvcSize } } } });
				} else {
					volumes.push({ name: vn, persistentVolumeClaim: { claimName: claim } });
					if (!pvcMade.has(claim)) {
						pvcMade.add(claim);
						docs.push({ apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: meta(claim), spec: { accessModes: ['ReadWriteOnce'], ...(opt.storageClass ? { storageClassName: opt.storageClass } : {}), resources: { requests: { storage: opt.pvcSize } } } });
					}
				}
			} else if (type === 'volume') {
				const vn = volName('anon');
				volumes.push({ name: vn, emptyDir: {} });
				mounts.push({ name: vn, mountPath: target });
				info(`이름 없는 볼륨 ${target} 는 emptyDir 로 옮겼습니다 (파드가 지워지면 사라집니다)`);
			} else if (type === 'tmpfs') {
				const vn = volName('tmp');
				const size = (v as Obj)?.tmpfs ? ((v as Obj).tmpfs as Obj).size : undefined;
				volumes.push({ name: vn, emptyDir: { medium: 'Memory', ...(size != null ? { sizeLimit: k8sMemory(size) ?? String(size) } : {}) } });
				mounts.push({ name: vn, mountPath: target });
			} else if (type === 'bind') {
				const file = /\.[A-Za-z0-9]{1,6}$/.test(String(source)) || /\.[A-Za-z0-9]{1,6}$/.test(target);
				const vn = volName(file ? `${name}-${target.split('/').pop()}` : 'host');
				if (file) {
					const cm = k8sName(`${name}-${target.split('/').pop()}`);
					const key = target.split('/').pop()!;
					if (!configMade.has(cm)) {
						configMade.add(cm);
						docs.push({ apiVersion: 'v1', kind: 'ConfigMap', metadata: meta(cm, labels), data: { [key]: `# ${source} 내용을 여기에 넣거나: kubectl create configmap ${cm} --from-file=${key}=${source}\n` } });
					}
					volumes.push({ name: vn, configMap: { name: cm } });
					mounts.push({ name: vn, mountPath: target, subPath: key, readOnly: true });
					info(`파일 마운트 ${source} → ConfigMap ${cm} 로 옮겼습니다. 내용을 채우세요 (subPath 마운트는 ConfigMap 을 바꿔도 자동 반영되지 않습니다)`);
				} else {
					volumes.push({ name: vn, emptyDir: {} });
					mounts.push({ name: vn, mountPath: target, ...(ro ? { readOnly: true } : {}) });
					warn(`폴더 바인드 ${source}:${target} 는 클러스터 노드에 그 폴더가 없으니 emptyDir 로 바꿔 두었습니다. 데이터라면 PVC, 설정이라면 ConfigMap 을 쓰세요`);
				}
			}
		}
		for (const t of [s.tmpfs].flat().filter(Boolean) as string[]) {
			const [path] = String(t).split(':');
			const vn = volName('tmp');
			volumes.push({ name: vn, emptyDir: { medium: 'Memory' } });
			mounts.push({ name: vn, mountPath: path });
		}
		for (const sec of (s.secrets as unknown[]) ?? []) {
			const sname = typeof sec === 'string' ? sec : String((sec as Obj).source);
			const target = typeof sec === 'object' && sec && (sec as Obj).target ? String((sec as Obj).target) : sname;
			const path = target.startsWith('/') ? target : `/run/secrets/${target}`;
			const kname = k8sName(`${sname}`);
			if (!secretMade.has(kname)) {
				secretMade.add(kname);
				const def = topSecrets[sname];
				docs.push({ apiVersion: 'v1', kind: 'Secret', metadata: meta(kname), type: 'Opaque', stringData: { [sname]: def?.file ? `# kubectl create secret generic ${kname} --from-file=${sname}=${def.file}` : '' } });
			}
			const vn = volName(`secret-${sname}`);
			volumes.push({ name: vn, secret: { secretName: kname, items: [{ key: sname, path: path.split('/').pop() }] } });
			mounts.push({ name: vn, mountPath: path, subPath: path.split('/').pop(), readOnly: true });
		}
		for (const cf of (s.configs as unknown[]) ?? []) {
			const cname = typeof cf === 'string' ? cf : String((cf as Obj).source);
			const target = typeof cf === 'object' && cf && (cf as Obj).target ? String((cf as Obj).target) : `/${cname}`;
			const kname = k8sName(cname);
			if (!configMade.has(kname)) {
				configMade.add(kname);
				const def = topConfigs[cname];
				docs.push({ apiVersion: 'v1', kind: 'ConfigMap', metadata: meta(kname), data: { [cname]: def?.content != null ? String(def.content) : `# kubectl create configmap ${kname} --from-file=${cname}=${def?.file ?? '파일'}\n` } });
			}
			const vn = volName(`config-${cname}`);
			volumes.push({ name: vn, configMap: { name: kname } });
			mounts.push({ name: vn, mountPath: target, subPath: cname, readOnly: true });
		}
		if (mounts.length) c.volumeMounts = mounts;

		const pod: Obj = { containers: [c] };
		if (volumes.length) pod.volumes = volumes;
		const grace = secs(s.stop_grace_period, 0);
		if (grace != null) pod.terminationGracePeriodSeconds = grace;
		if (s.hostname) pod.hostname = k8sName(String(s.hostname));
		const hosts = Array.isArray(s.extra_hosts) ? (s.extra_hosts as string[]).map((h) => h.split(/[:=](?=[^:=]*$)/)) : Object.entries((s.extra_hosts as Obj) ?? {}).map(([k, v]) => [k, String(v)]);
		if (hosts.length) {
			const byIp = new Map<string, string[]>();
			for (const [h, ip] of hosts) pushTo(byIp, ip, h);
			pod.hostAliases = [...byIp].map(([ip, hostnames]) => ({ ip, hostnames }));
		}
		const dns = [s.dns].flat().filter(Boolean) as string[];
		const dnsSearch = [s.dns_search].flat().filter(Boolean) as string[];
		if (dns.length || dnsSearch.length) pod.dnsConfig = { ...(dns.length ? { nameservers: dns } : {}), ...(dnsSearch.length ? { searches: dnsSearch } : {}) };
		if (s.network_mode === 'host') {
			pod.hostNetwork = true;
			warn('network_mode: host → hostNetwork: true. 노드 포트를 직접 쓰니 꼭 필요할 때만');
		}
		if (s.init) info('init: true 는 K8s 에 없습니다. 좀비 프로세스가 걱정되면 이미지에 tini 를 넣으세요');
		const restart = String(s.restart ?? 'always');
		if (restart === 'no' || restart.startsWith('on-failure')) info(`restart: ${restart} → Deployment 는 항상 다시 띄웁니다. 한 번만 돌릴 작업이면 Job 으로 바꾸세요`);
		const annotations = Object.fromEntries(envMap(s.labels).map(([k, v]) => [k, v ?? '']));

		const template: Obj = { metadata: { labels, ...(Object.keys(annotations).length ? { annotations } : {}) }, spec: pod };
		const replicas = deploy.replicas != null ? Number(deploy.replicas) : 1;
		const stateful = opt.statefulForVolumes && hasVolume;
		if (stateful) {
			docs.push({ apiVersion: 'apps/v1', kind: 'StatefulSet', metadata: meta(name, labels), spec: { serviceName: name, replicas, selector: { matchLabels: labels }, template, volumeClaimTemplates: claimTemplates } });
			if (replicas > 1) info(`StatefulSet 은 파드마다 PVC 가 따로 생깁니다 (${claimTemplates.map((t) => (t.metadata as Obj).name).join(', ')}-${name}-0, -1, …)`);
		} else {
			docs.push({ apiVersion: 'apps/v1', kind: 'Deployment', metadata: meta(name, labels), spec: { replicas, selector: { matchLabels: labels }, template } });
			if (replicas > 1 && pvcFor.length) warn('replicas 가 2 이상인데 ReadWriteOnce PVC 를 같이 쓰면 다른 노드의 파드가 붙지 못합니다');
		}
		// Service: compose 의 서비스 이름 = DNS 이름이 그대로 되도록
		if (ports.length && s.network_mode !== 'host') {
			const type = published ? opt.serviceType : 'ClusterIP';
			const svcPorts = ports.map((p) => ({
				name: `${p.protocol === 'UDP' ? 'udp' : 'tcp'}-${p.target}`,
				port: type === 'ClusterIP' ? p.target : (p.published ?? p.target),
				targetPort: p.target,
				...(p.protocol === 'UDP' ? { protocol: 'UDP' } : {}),
				...(type === 'NodePort' && p.published && p.published >= 30000 && p.published <= 32767 ? { nodePort: p.published } : {})
			}));
			docs.push({ apiVersion: 'v1', kind: 'Service', metadata: meta(name, labels), spec: { ...(type !== 'ClusterIP' ? { type } : {}), selector: labels, ports: svcPorts } });
			if (published && type === 'ClusterIP') info(`게시 포트(${ports.filter((p) => p.published).map((p) => `${p.published}:${p.target}`).join(', ')})는 ClusterIP Service 로 옮겼습니다. 밖에서 들어오려면 Ingress/Gateway 를 붙이거나 Service 종류를 바꾸세요`);
			if (type === 'NodePort' && ports.some((p) => p.published && (p.published < 30000 || p.published > 32767))) info('NodePort 는 30000~32767 만 쓸 수 있어 nodePort 를 비워 두었습니다 (자동 배정)');
		}
		const deps = Array.isArray(s.depends_on) ? (s.depends_on as string[]) : Object.keys((s.depends_on as Obj) ?? {});
		if (deps.length) info(`depends_on(${deps.join(', ')})은 K8s 에 없습니다. 앱이 재시도하게 하거나 initContainer 로 기다리세요`);
		const ignored = ['networks', 'links', 'external_links', 'container_name', 'logging', 'ulimits', 'sysctls', 'devices', 'profiles', 'develop', 'extends', 'cgroup_parent', 'pid', 'ipc', 'shm_size'].filter((k) => k in s);
		if (ignored.length) info(`${ignored.join(', ')} 는 옮기지 않았습니다`);
	}
	return { yaml: docs.map((d) => toYaml(d)).join('---\n'), docs, notes };
}
