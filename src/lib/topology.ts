// docker compose·Kubernetes YAML → 구조 그래프(노드·연결)와 끊긴 연결 점검.
// compose: 서비스·네트워크·볼륨·시크릿, depends_on, 게시 포트, 컨테이너 안 localhost 로 다른 서비스를 부르는 실수.
// K8s: Ingress → Service → 워크로드(selector·targetPort) → ConfigMap·Secret·PVC·ServiceAccount, HPA.
// 정답 확인: tests/fixtures/topology/make.sh (docker compose config 오류, k3s 의 endpoints·이벤트).
import { parseAllDocuments } from 'yaml';
import { wellKnownPorts } from './k8s';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type NodeKind =
	| 'service'
	| 'network'
	| 'volume'
	| 'bind'
	| 'secret'
	| 'config'
	| 'port'
	| 'ingress'
	| 'k8s-service'
	| 'workload'
	| 'configmap'
	| 'k8s-secret'
	| 'pvc'
	| 'serviceaccount'
	| 'hpa';
export type GNode = {
	id: string;
	kind: NodeKind;
	label: string;
	sub?: string;
	/** 열 (왼쪽부터) */
	col: number;
	/** YAML 에 없는데 참조만 된 것 */
	missing?: boolean;
	chips?: string[];
	details: [string, string][];
	ns?: string;
};
export type GEdge = { from: string; to: string; label?: string; kind: 'depends' | 'network' | 'mount' | 'port' | 'route' | 'select' | 'ref' | 'scale'; broken?: boolean };
export type Issue = { level: 'error' | 'warning' | 'info'; title: string; detail: string; nodes: string[] };
export type Graph = { kind: 'compose' | 'k8s'; nodes: GNode[]; edges: GEdge[]; issues: Issue[]; networks?: string[] };

export class TopologyError extends Error {}

export function build(text: string): Graph {
	const docs = parseAllDocuments(text);
	const errs = docs.flatMap((d) => d.errors);
	if (errs.length) throw new TopologyError(`YAML 오류: ${errs[0].message.split('\n')[0]}`);
	const objs = docs.map((d) => d.toJS({ maxAliasCount: 1000 }) as Obj).filter((o) => o && typeof o === 'object');
	if (objs.length === 1 && objs[0].services && typeof objs[0].services === 'object' && !objs[0].kind) return compose(objs[0]);
	const k = objs.flatMap((o) => (o.kind === 'List' && Array.isArray(o.items) ? o.items : [o])).filter((o: Obj) => o?.kind && o?.apiVersion);
	if (k.length) return kube(k);
	throw new TopologyError('docker compose(services:) 나 Kubernetes(apiVersion·kind) YAML 이 아닙니다');
}

// ── compose ──
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null ? [] : [v]);
function envMap(v: unknown): Record<string, string> {
	if (Array.isArray(v))
		return Object.fromEntries(
			v.map((x) => {
				const s = String(x);
				const i = s.indexOf('=');
				return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)];
			})
		);
	if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x == null ? '' : String(x)]));
	return {};
}
type Port = { host?: string; hostIp?: string; container: string; proto: string };
export function parsePort(p: unknown): Port | null {
	if (p && typeof p === 'object') {
		const o = p as Obj;
		return { container: String(o.target), host: o.published != null ? String(o.published) : undefined, hostIp: o.host_ip, proto: o.protocol ?? 'tcp' };
	}
	const [body, proto = 'tcp'] = String(p).split('/');
	const v6 = /^\[([^\]]+)\]:(.*)$/.exec(body);
	const parts = v6 ? [v6[1], ...v6[2].split(':')] : body.split(':');
	const container = parts.pop()!;
	const host = parts.pop() || undefined;
	const hostIp = parts.length ? parts.join(':') : undefined;
	if (!/^\d+(-\d+)?$/.test(container) || (host && !/^\d+(-\d+)?$/.test(host))) return null;
	return { hostIp, host, container, proto };
}
type Mount = { type: 'volume' | 'bind' | 'tmpfs'; source?: string; target: string; ro: boolean };
function parseMount(v: unknown): Mount | null {
	if (v && typeof v === 'object') {
		const o = v as Obj;
		return { type: o.type ?? 'volume', source: o.source, target: o.target, ro: !!o.read_only };
	}
	const parts = String(v).split(':');
	if (parts.length === 1) return { type: 'volume', target: parts[0], ro: false }; // 익명 볼륨
	const [source, target, mode] = parts;
	const bind = /^[./~]|^[A-Za-z]$|^\$/.test(source) || source.includes('/');
	return { type: bind ? 'bind' : 'volume', source, target, ro: /\bro\b/.test(mode ?? '') };
}

function compose(c: Obj): Graph {
	const nodes: GNode[] = [];
	const edges: GEdge[] = [];
	const issues: Issue[] = [];
	const services: Obj = c.services ?? {};
	const names = Object.keys(services);
	const topNet: Obj = c.networks ?? {};
	const topVol: Obj = c.volumes ?? {};
	const topSec: Obj = c.secrets ?? {};
	const topCfg: Obj = c.configs ?? {};
	const usedNet = new Set<string>(),
		usedVol = new Set<string>();
	const netOf: Record<string, string[]> = {};
	const portsOf: Record<string, Port[]> = {};
	const deps: Record<string, { name: string; condition: string }[]> = {};

	for (const n of names) {
		const s: Obj = services[n] ?? {};
		const d = s.depends_on;
		deps[n] = Array.isArray(d) ? d.map((x) => ({ name: String(x), condition: 'service_started' })) : d && typeof d === 'object' ? Object.entries(d).map(([k, v]) => ({ name: k, condition: (v as Obj)?.condition ?? 'service_started' })) : [];
		portsOf[n] = asList(s.ports).map(parsePort).filter((x): x is Port => !!x);
		if (s.network_mode) netOf[n] = [];
		else if (Array.isArray(s.networks)) netOf[n] = s.networks.map(String);
		else if (s.networks && typeof s.networks === 'object') netOf[n] = Object.keys(s.networks);
		else netOf[n] = ['default'];
	}
	// 열: depends_on 깊이 (기다리는 쪽이 왼쪽)
	const depth: Record<string, number> = {};
	const depthOf = (n: string, seen: Set<string>): number => {
		if (depth[n] !== undefined) return depth[n];
		if (seen.has(n)) {
			issues.push({ level: 'error', title: `depends_on 순환: ${[...seen, n].join(' → ')}`, detail: 'compose 가 "dependency cycle detected" 로 시작하지 않습니다.', nodes: [...seen].map((x) => 's:' + x) });
			return 0;
		}
		seen.add(n);
		const ds = (deps[n] ?? []).filter((x) => names.includes(x.name)).map((x) => depthOf(x.name, new Set(seen)));
		return (depth[n] = ds.length ? Math.max(...ds) + 1 : 0);
	};
	names.forEach((n) => depthOf(n, new Set()));
	const maxD = Math.max(0, ...Object.values(depth));
	const anyPorts = names.some((n) => portsOf[n].some((p) => p.host));
	const svcCol = (n: string) => (anyPorts ? 1 : 0) + (maxD - depth[n]);
	const resCol = (anyPorts ? 1 : 0) + maxD + 1;

	const hostPorts = new Map<string, string>();
	for (const n of names) {
		const s: Obj = services[n] ?? {};
		const image = s.image ? String(s.image) : s.build ? `build: ${typeof s.build === 'string' ? s.build : (s.build.context ?? '.')}` : '(image 없음)';
		const env = envMap(s.environment);
		const chips = [...netOf[n].map((x) => `net:${x}`)];
		if (s.network_mode) chips.push(`network_mode: ${s.network_mode}`);
		if (s.deploy?.replicas) chips.push(`×${s.deploy.replicas}`);
		if (s.profiles) chips.push(`profiles: ${asList(s.profiles).join(',')}`);
		const details: [string, string][] = [['image', image]];
		if (s.container_name) details.push(['container_name', s.container_name]);
		if (portsOf[n].length) details.push(['ports', portsOf[n].map((p) => (p.host ? `${p.hostIp ? p.hostIp + ':' : ''}${p.host} → ${p.container}` : `${p.container} (호스트에 안 엶)`) + (p.proto !== 'tcp' ? '/' + p.proto : '')).join(', ')]);
		if (s.expose) details.push(['expose', asList(s.expose).join(', ')]);
		if (s.healthcheck) details.push(['healthcheck', s.healthcheck.disable ? '끔' : asList(s.healthcheck.test).join(' ')]);
		if (Object.keys(env).length) details.push(['environment', Object.keys(env).join(', ')]);
		if (s.env_file) details.push(['env_file', asList(s.env_file).map((x) => (typeof x === 'object' ? (x as Obj).path : x)).join(', ')]);
		if (s.restart) details.push(['restart', s.restart]);
		nodes.push({ id: 's:' + n, kind: 'service', label: n, sub: image, col: svcCol(n), chips, details });

		// 포트
		for (const p of portsOf[n]) {
			if (!p.host) continue;
			const key = `${p.hostIp ?? '0.0.0.0'}:${p.host}/${p.proto}`;
			const other = hostPorts.get(`${p.host}/${p.proto}`);
			if (other && other !== n) issues.push({ level: 'error', title: `호스트 포트 ${p.host} 를 두 서비스가 씀`, detail: `${other} 와 ${n} 이 같은 호스트 포트를 게시합니다. 두 번째 컨테이너가 "port is already allocated" 로 뜨지 않습니다.`, nodes: ['s:' + other, 's:' + n] });
			hostPorts.set(`${p.host}/${p.proto}`, n);
			const pid = 'p:' + key;
			if (!nodes.some((x) => x.id === pid)) nodes.push({ id: pid, kind: 'port', label: `${p.hostIp && p.hostIp !== '0.0.0.0' ? p.hostIp + ':' : ':'}${p.host}`, sub: p.hostIp === '127.0.0.1' ? '이 컴퓨터에서만' : '호스트 포트', col: 0, details: [['게시', `${key} → ${n}:${p.container}`]] });
			edges.push({ from: pid, to: 's:' + n, kind: 'port', label: `→ ${p.container}` });
			if (s.network_mode === 'host') issues.push({ level: 'warning', title: `${n}: network_mode host 인데 ports 가 있음`, detail: 'host 네트워크에서는 ports 가 무시되고 컨테이너가 호스트 포트를 바로 씁니다.', nodes: ['s:' + n] });
		}
		// 네트워크
		for (const net of netOf[n]) {
			usedNet.add(net);
			if (net !== 'default' && !(net in topNet)) issues.push({ level: 'error', title: `${n}: 선언하지 않은 네트워크 ${net}`, detail: `맨 아래 networks: 에 ${net} 이 없습니다. compose 가 "refers to undefined network ${net}" 로 거부합니다.`, nodes: ['s:' + n] });
		}
		if (typeof s.network_mode === 'string' && s.network_mode.startsWith('service:')) {
			const t = s.network_mode.slice(8);
			edges.push({ from: 's:' + n, to: 's:' + t, kind: 'network', label: 'network_mode', broken: !names.includes(t) });
		}
		// 볼륨
		for (const v of asList(s.volumes)) {
			const m = parseMount(v);
			if (!m) continue;
			if (m.type === 'volume' && m.source) {
				usedVol.add(m.source);
				const id = 'v:' + m.source;
				const declared = m.source in topVol;
				if (!nodes.some((x) => x.id === id)) nodes.push({ id, kind: 'volume', label: m.source, sub: declared ? (topVol[m.source]?.external ? '외부 볼륨' : '이름 있는 볼륨') : '선언 안 됨', col: resCol, missing: !declared, details: [] });
				nodes.find((x) => x.id === id)!.details.push([n, `${m.target}${m.ro ? ' (읽기 전용)' : ''}`]);
				edges.push({ from: 's:' + n, to: id, kind: 'mount', label: m.target + (m.ro ? ' ro' : ''), broken: !declared });
				if (!declared) issues.push({ level: 'error', title: `${n}: 선언하지 않은 볼륨 ${m.source}`, detail: `맨 아래 volumes: 에 ${m.source} 가 없습니다. compose 가 "refers to undefined volume" 으로 거부합니다. 호스트 폴더를 뜻했다면 ./${m.source} 처럼 경로로 적으세요.`, nodes: ['s:' + n] });
			} else if (m.type === 'bind' && m.source) {
				const id = 'b:' + m.source;
				if (!nodes.some((x) => x.id === id)) nodes.push({ id, kind: 'bind', label: m.source, sub: '호스트 경로', col: resCol, details: [] });
				nodes.find((x) => x.id === id)!.details.push([n, `${m.target}${m.ro ? ' (읽기 전용)' : ''}`]);
				edges.push({ from: 's:' + n, to: id, kind: 'mount', label: m.target + (m.ro ? ' ro' : '') });
			}
		}
		for (const [list, top, kind] of [
			[s.secrets, topSec, 'secret'],
			[s.configs, topCfg, 'config']
		] as const) {
			for (const x of asList(list)) {
				const name = typeof x === 'object' ? (x as Obj).source : String(x);
				const id = `${kind}:${name}`;
				const declared = name in top;
				if (!nodes.some((y) => y.id === id)) nodes.push({ id, kind, label: name, sub: kind === 'secret' ? 'secret' : 'config', col: resCol, missing: !declared, details: [] });
				edges.push({ from: 's:' + n, to: id, kind: 'ref', broken: !declared });
				if (!declared) issues.push({ level: 'error', title: `${n}: 선언하지 않은 ${kind} ${name}`, detail: `맨 아래 ${kind}s: 에 ${name} 이 없습니다.`, nodes: ['s:' + n] });
			}
		}
		// depends_on
		for (const d of deps[n]) {
			const ok = names.includes(d.name);
			edges.push({ from: 's:' + n, to: 's:' + d.name, kind: 'depends', label: d.condition.replace('service_', ''), broken: !ok });
			if (!ok) issues.push({ level: 'error', title: `${n}: depends_on 의 ${d.name} 서비스가 없음`, detail: 'compose 가 "depends on undefined service" 로 거부합니다. 서비스 이름 오타인지 보세요 (container_name 이 아니라 services: 아래 이름).', nodes: ['s:' + n] });
			else {
				const t: Obj = services[d.name] ?? {};
				if (d.condition === 'service_healthy' && (!t.healthcheck || t.healthcheck.disable)) issues.push({ level: 'error', title: `${n}: ${d.name} 의 healthcheck 가 없는데 service_healthy 를 기다림`, detail: `${d.name} 에 healthcheck 가 없으면 compose 가 "is missing a healthcheck" 로 거부합니다 (이미지에 HEALTHCHECK 가 있으면 됨).`, nodes: ['s:' + n, 's:' + d.name] });
				if (d.condition === 'service_started' && wellKnownPorts(String(t.image ?? '')).length) issues.push({ level: 'info', title: `${n} → ${d.name}: 시작만 기다림`, detail: `depends_on 기본값(service_started)은 ${d.name} 컨테이너가 뜨기만 하면 넘어갑니다. DB 가 접속을 받을 준비를 기다리려면 ${d.name} 에 healthcheck 를 넣고 condition: service_healthy 로.`, nodes: ['s:' + n] });
				const shared = netOf[n].some((x) => netOf[d.name].includes(x));
				if (!shared && !services[n]?.network_mode && !t.network_mode) issues.push({ level: 'warning', title: `${n} 와 ${d.name} 가 같은 네트워크에 없음`, detail: `${n}: ${netOf[n].join(', ')} / ${d.name}: ${netOf[d.name].join(', ')}. 서로 이름으로 접속할 수 없습니다.`, nodes: ['s:' + n, 's:' + d.name] });
			}
		}
		// 컨테이너 안 localhost
		for (const [k, v] of Object.entries(env)) {
			const m = /(?:localhost|127\.0\.0\.1)(?::(\d+))?/.exec(v);
			if (!m) continue;
			const port = m[1];
			const target = names.find((o) => o !== n && (portsOf[o].some((p) => p.container === port || p.host === port) || wellKnownPorts(String(services[o]?.image ?? '')).map(String).includes(port ?? '')));
			if (target && services[n]?.network_mode !== 'host')
				issues.push({ level: 'error', title: `${n}: ${k} 가 localhost${port ? ':' + port : ''} 를 가리킴`, detail: `컨테이너 안의 localhost 는 그 컨테이너 자신입니다. ${target} 에 붙으려면 서비스 이름을 쓰세요: ${v.replace(/localhost|127\.0\.0\.1/, target)}`, nodes: ['s:' + n, 's:' + target] });
		}
		if (s.links) issues.push({ level: 'info', title: `${n}: links`, detail: 'links 는 옛 기능입니다. 같은 네트워크에 있으면 서비스 이름으로 바로 접속됩니다.', nodes: ['s:' + n] });
	}
	for (const net of Object.keys(topNet)) if (!usedNet.has(net)) issues.push({ level: 'info', title: `쓰지 않는 네트워크 ${net}`, detail: '어느 서비스도 이 네트워크에 붙지 않습니다.', nodes: [] });
	for (const v of Object.keys(topVol)) if (!usedVol.has(v)) issues.push({ level: 'info', title: `쓰지 않는 볼륨 ${v}`, detail: '어느 서비스도 이 볼륨을 마운트하지 않습니다.', nodes: [] });
	const cn = new Map<string, string>();
	for (const n of names) {
		const x = services[n]?.container_name;
		if (!x) continue;
		if (cn.has(x)) issues.push({ level: 'error', title: `container_name ${x} 가 두 번`, detail: `${cn.get(x)} 와 ${n}. 컨테이너 이름은 겹칠 수 없습니다.`, nodes: ['s:' + cn.get(x), 's:' + n] });
		cn.set(x, n);
		if (services[n]?.deploy?.replicas > 1) issues.push({ level: 'error', title: `${n}: container_name 과 replicas 를 함께 씀`, detail: '이름이 고정이라 둘 이상 띄울 수 없습니다.', nodes: ['s:' + n] });
	}
	const networks = [...new Set(Object.values(netOf).flat())];
	return { kind: 'compose', nodes, edges, issues: sortIssues(issues), networks };
}

// ── Kubernetes ──
const WORKLOADS = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job', 'CronJob', 'Pod']);
function podSpec(o: Obj): Obj | undefined {
	if (o.kind === 'Pod') return o.spec;
	if (o.kind === 'CronJob') return o.spec?.jobTemplate?.spec?.template?.spec;
	return o.spec?.template?.spec;
}
function podLabels(o: Obj): Record<string, string> {
	if (o.kind === 'Pod') return o.metadata?.labels ?? {};
	if (o.kind === 'CronJob') return o.spec?.jobTemplate?.spec?.template?.metadata?.labels ?? {};
	return o.spec?.template?.metadata?.labels ?? {};
}
const nsOf = (o: Obj) => o.metadata?.namespace ?? '';
const key = (kind: string, ns: string, name: string) => `${kind}:${ns}/${name}`;

function kube(objs: Obj[]): Graph {
	const nodes: GNode[] = [];
	const edges: GEdge[] = [];
	const issues: Issue[] = [];
	const byKind = (k: string) => objs.filter((o) => o.kind === k);
	const has = (kind: string, ns: string, name: string) => objs.some((o) => o.kind === kind && nsOf(o) === ns && o.metadata?.name === name);
	const get = (kind: string, ns: string, name: string) => objs.find((o) => o.kind === kind && nsOf(o) === ns && o.metadata?.name === name);
	const multiNs = new Set(objs.map(nsOf)).size > 1;
	const nsLabel = (ns: string) => (ns && multiNs ? `${ns}/` : '');
	const add = (n: GNode) => {
		if (!nodes.some((x) => x.id === n.id)) nodes.push(n);
		return nodes.find((x) => x.id === n.id)!;
	};
	const workloads = objs.filter((o) => WORKLOADS.has(o.kind));
	const COL = { ingress: 0, svc: 1, hpa: 1, wl: 2, res: 3 };

	for (const w of workloads) {
		const ns = nsOf(w);
		const name = w.metadata?.name;
		const id = key('wl', ns, `${w.kind}/${name}`);
		const spec = podSpec(w) ?? {};
		const cs: Obj[] = [...(spec.initContainers ?? []), ...(spec.containers ?? [])];
		const labels = podLabels(w);
		add({
			id,
			kind: 'workload',
			label: `${nsLabel(ns)}${name}`,
			sub: `${w.kind}${w.spec?.replicas != null ? ` ×${w.spec.replicas}` : ''}`,
			col: COL.wl,
			ns,
			chips: Object.entries(labels).map(([k, v]) => `${k}=${v}`),
			details: cs.map((c) => [c.name + (spec.initContainers?.includes(c) ? ' (init)' : ''), `${c.image ?? ''}${(c.ports ?? []).length ? ` · 포트 ${(c.ports ?? []).map((p: Obj) => p.containerPort + (p.name ? `(${p.name})` : '')).join(', ')}` : ''}`])
		});
		// selector ↔ template labels
		const sel = w.spec?.selector?.matchLabels;
		if (sel && w.kind !== 'Pod' && w.kind !== 'CronJob' && w.kind !== 'Job') {
			const bad = Object.entries(sel).filter(([k, v]) => labels[k] !== v);
			if (bad.length) issues.push({ level: 'error', title: `${w.kind} ${name}: selector 가 파드 라벨과 다름`, detail: `selector ${bad.map(([k, v]) => `${k}=${v}`).join(', ')} 가 template 라벨에 없습니다. API 서버가 "selector does not match template labels" 로 거부합니다.`, nodes: [id] });
		}
		// 참조
		const refs: { kind: 'configmap' | 'k8s-secret' | 'pvc' | 'serviceaccount'; k8s: string; name: string; how: string; optional?: boolean; key?: string }[] = [];
		for (const c of cs) {
			for (const e of c.envFrom ?? []) {
				if (e.configMapRef) refs.push({ kind: 'configmap', k8s: 'ConfigMap', name: e.configMapRef.name, how: `${c.name} envFrom`, optional: e.configMapRef.optional });
				if (e.secretRef) refs.push({ kind: 'k8s-secret', k8s: 'Secret', name: e.secretRef.name, how: `${c.name} envFrom`, optional: e.secretRef.optional });
			}
			for (const e of c.env ?? []) {
				const r = e.valueFrom?.configMapKeyRef ?? e.valueFrom?.secretKeyRef;
				if (r) refs.push({ kind: e.valueFrom.configMapKeyRef ? 'configmap' : 'k8s-secret', k8s: e.valueFrom.configMapKeyRef ? 'ConfigMap' : 'Secret', name: r.name, how: `${c.name} env ${e.name}`, optional: r.optional, key: r.key });
			}
		}
		for (const v of spec.volumes ?? []) {
			if (v.configMap) refs.push({ kind: 'configmap', k8s: 'ConfigMap', name: v.configMap.name, how: `volume ${v.name}`, optional: v.configMap.optional });
			if (v.secret) refs.push({ kind: 'k8s-secret', k8s: 'Secret', name: v.secret.secretName, how: `volume ${v.name}`, optional: v.secret.optional });
			if (v.persistentVolumeClaim) refs.push({ kind: 'pvc', k8s: 'PersistentVolumeClaim', name: v.persistentVolumeClaim.claimName, how: `volume ${v.name}` });
			for (const s of v.projected?.sources ?? []) {
				if (s.configMap) refs.push({ kind: 'configmap', k8s: 'ConfigMap', name: s.configMap.name, how: `volume ${v.name}`, optional: s.configMap.optional });
				if (s.secret) refs.push({ kind: 'k8s-secret', k8s: 'Secret', name: s.secret.name, how: `volume ${v.name}`, optional: s.secret.optional });
			}
		}
		for (const s of spec.imagePullSecrets ?? []) refs.push({ kind: 'k8s-secret', k8s: 'Secret', name: s.name, how: 'imagePullSecrets' });
		if (spec.serviceAccountName && spec.serviceAccountName !== 'default') refs.push({ kind: 'serviceaccount', k8s: 'ServiceAccount', name: spec.serviceAccountName, how: 'serviceAccountName' });
		for (const t of w.spec?.volumeClaimTemplates ?? []) {
			const tid = key('pvc', ns, `${t.metadata?.name}-${name}-N`);
			add({ id: tid, kind: 'pvc', label: `${t.metadata?.name}-${name}-N`, sub: `volumeClaimTemplate${t.spec?.storageClassName ? ` · ${t.spec.storageClassName}` : ''}`, col: COL.res, ns, details: [['크기', t.spec?.resources?.requests?.storage ?? '']] });
			edges.push({ from: id, to: tid, kind: 'mount' });
		}
		for (const r of refs) {
			if (r.name === 'kube-root-ca.crt') continue;
			const present = has(r.k8s, ns, r.name);
			const rid = key(r.kind, ns, r.name);
			const n = add({ id: rid, kind: r.kind, label: `${nsLabel(ns)}${r.name}`, sub: r.k8s + (present ? '' : ' · YAML 에 없음'), col: COL.res, ns, missing: !present, details: [] });
			n.details.push([`${name}`, r.how + (r.key ? ` (키 ${r.key})` : '') + (r.optional ? ' · optional' : '')]);
			edges.push({ from: id, to: rid, kind: r.kind === 'pvc' ? 'mount' : 'ref', label: r.key, broken: !present && !r.optional });
			if (!present && !r.optional) {
				const effect =
					r.how === 'imagePullSecrets'
						? '이미지를 받을 때 인증 없이 시도합니다 (비공개 레지스트리면 ImagePullBackOff).'
						: r.kind === 'pvc'
							? '파드가 Pending 에 머뭅니다 (persistentvolumeclaim not found).'
							: r.kind === 'serviceaccount'
								? '파드를 만들지 못합니다 (error looking up service account).'
								: r.how.startsWith('volume')
									? '파드가 ContainerCreating 에서 멈춥니다 (FailedMount).'
									: '컨테이너가 CreateContainerConfigError 로 뜨지 않습니다.';
				issues.push({ level: 'warning', title: `${name}: ${r.k8s} ${r.name} 가 YAML 에 없음`, detail: `${r.how} 에서 씁니다. 클러스터에 이미 있으면 괜찮지만, 없으면 ${effect}`, nodes: [id, rid] });
			} else if (present && r.key) {
				const o = get(r.k8s, ns, r.name)!;
				const keys = Object.keys({ ...(o.data ?? {}), ...(o.stringData ?? {}), ...(o.binaryData ?? {}) });
				if (!keys.includes(r.key) && !r.optional) issues.push({ level: 'error', title: `${name}: ${r.k8s} ${r.name} 에 키 ${r.key} 가 없음`, detail: `있는 키: ${keys.join(', ') || '없음'}. 컨테이너가 CreateContainerConfigError (couldn't find key) 로 뜨지 않습니다.`, nodes: [id, rid] });
			}
		}
	}
	for (const o of objs.filter((x) => ['ConfigMap', 'Secret', 'PersistentVolumeClaim', 'ServiceAccount'].includes(x.kind))) {
		const kind = ({ ConfigMap: 'configmap', Secret: 'k8s-secret', PersistentVolumeClaim: 'pvc', ServiceAccount: 'serviceaccount' } as const)[o.kind as 'ConfigMap'];
		const ns = nsOf(o);
		const n = add({ id: key(kind, ns, o.metadata?.name), kind, label: `${nsLabel(ns)}${o.metadata?.name}`, sub: o.kind + (o.kind === 'Secret' && o.type ? ` · ${o.type}` : '') + (o.kind === 'PersistentVolumeClaim' && o.spec?.storageClassName ? ` · ${o.spec.storageClassName}` : ''), col: COL.res, ns, details: [] });
		if (o.kind === 'ConfigMap' || o.kind === 'Secret') n.details.unshift(['키', Object.keys({ ...(o.data ?? {}), ...(o.stringData ?? {}) }).join(', ')]);
		if (o.kind === 'PersistentVolumeClaim') n.details.unshift(['크기', `${o.spec?.resources?.requests?.storage ?? ''} ${(o.spec?.accessModes ?? []).join(',')}`]);
	}

	// Service → 워크로드
	for (const s of byKind('Service')) {
		const ns = nsOf(s);
		const name = s.metadata?.name;
		const id = key('svc', ns, name);
		const ports: Obj[] = s.spec?.ports ?? [];
		const type = s.spec?.type ?? 'ClusterIP';
		add({ id, kind: 'k8s-service', label: `${nsLabel(ns)}${name}`, sub: `${type}${s.spec?.clusterIP === 'None' ? ' (headless)' : ''} · ${ports.map((p) => `${p.port}${p.targetPort != null && p.targetPort !== p.port ? '→' + p.targetPort : ''}${p.nodePort ? ` (node ${p.nodePort})` : ''}`).join(', ')}`, col: COL.svc, ns, chips: Object.entries(s.spec?.selector ?? {}).map(([k, v]) => `${k}=${v}`), details: s.spec?.selector ? [] : [['selector', '없음 (Endpoints 를 직접 관리)']] });
		if (type === 'ExternalName' || !s.spec?.selector) continue;
		const sel = s.spec.selector as Record<string, string>;
		const hits = workloads.filter((w) => nsOf(w) === ns && Object.entries(sel).every(([k, v]) => podLabels(w)[k] === v));
		for (const w of hits) edges.push({ from: id, to: key('wl', ns, `${w.kind}/${w.metadata?.name}`), kind: 'select' });
		const sameNs = workloads.filter((w) => nsOf(w) === ns);
		if (!hits.length && sameNs.length) {
			const near = sameNs.map((w) => ({ w, l: podLabels(w) })).find(({ l }) => Object.keys(sel).some((k) => k in l));
			issues.push({ level: 'error', title: `Service ${name}: selector 에 맞는 파드가 없음`, detail: `selector ${Object.entries(sel).map(([k, v]) => `${k}=${v}`).join(', ')}. Endpoints 가 비어 이 Service 로 가는 요청이 실패합니다 (Ingress 면 503).${near ? ` 비슷한 것: ${near.w.kind} ${near.w.metadata?.name} 의 라벨 ${Object.entries(near.l).map(([k, v]) => `${k}=${v}`).join(', ')}` : ''}`, nodes: [id] });
		}
		// targetPort
		for (const w of hits) {
			const cports: Obj[] = (podSpec(w)?.containers ?? []).flatMap((c: Obj) => c.ports ?? []);
			for (const p of ports) {
				const tp = p.targetPort ?? p.port;
				if (typeof tp === 'string' && !/^\d+$/.test(tp)) {
					if (!cports.some((c) => c.name === tp)) issues.push({ level: 'error', title: `Service ${name}: targetPort 이름 ${tp} 가 ${w.metadata?.name} 에 없음`, detail: `컨테이너 포트 이름: ${cports.map((c) => c.name).filter(Boolean).join(', ') || '없음'}. Endpoints 에 이 포트가 빠집니다.`, nodes: [id, key('wl', nsOf(w), `${w.kind}/${w.metadata?.name}`)] });
				} else if (cports.length && !cports.some((c) => +c.containerPort === +tp)) issues.push({ level: 'warning', title: `Service ${name}: targetPort ${tp} 가 ${w.metadata?.name} 의 containerPort(${cports.map((c) => c.containerPort).join(', ')}) 와 다름`, detail: 'containerPort 는 문서용이라 앱이 그 포트에서 듣고 있으면 됩니다. 아니라면 연결이 거부됩니다 (connection refused).', nodes: [id] });
			}
		}
	}

	// Ingress → Service
	for (const ing of byKind('Ingress')) {
		const ns = nsOf(ing);
		const name = ing.metadata?.name;
		const id = key('ing', ns, name);
		const rules: Obj[] = ing.spec?.rules ?? [];
		const hosts = rules.map((r) => r.host ?? '*');
		add({ id, kind: 'ingress', label: `${nsLabel(ns)}${name}`, sub: `${ing.spec?.ingressClassName ?? ing.metadata?.annotations?.['kubernetes.io/ingress.class'] ?? 'Ingress'} · ${[...new Set(hosts)].join(', ')}`, col: COL.ingress, ns, details: [] });
		const backends: { svc: string; port: unknown; path: string; short?: string }[] = [];
		for (const r of rules)
			for (const p of r.http?.paths ?? []) {
				const b = p.backend ?? {};
				backends.push({ svc: b.service?.name ?? b.serviceName, port: b.service?.port?.number ?? b.service?.port?.name ?? b.servicePort, path: `${r.host ?? '*'}${p.path ?? '/'}`, short: p.path ?? '/' });
			}
		const db = ing.spec?.defaultBackend ?? ing.spec?.backend;
		if (db) backends.push({ svc: db.service?.name ?? db.serviceName, port: db.service?.port?.number ?? db.service?.port?.name ?? db.servicePort, path: '(기본)' });
		for (const b of backends) {
			if (!b.svc) continue;
			const sid = key('svc', ns, b.svc);
			const svc = get('Service', ns, b.svc);
			nodes.find((x) => x.id === id)!.details.push([b.path, `${b.svc}:${b.port}`]);
			if (!svc) {
				add({ id: sid, kind: 'k8s-service', label: `${nsLabel(ns)}${b.svc}`, sub: 'Service · YAML 에 없음', col: COL.svc, ns, missing: true, details: [] });
				issues.push({ level: 'warning', title: `Ingress ${name}: Service ${b.svc} 가 YAML 에 없음`, detail: `${b.path} 가 가리킵니다. 클러스터에도 없으면 503 (service not found) 입니다.`, nodes: [id, sid] });
			} else {
				const ok = (svc.spec?.ports ?? []).some((p: Obj) => (typeof b.port === 'number' ? p.port === b.port : p.name === b.port));
				if (!ok) issues.push({ level: 'error', title: `Ingress ${name}: Service ${b.svc} 에 포트 ${b.port} 가 없음`, detail: `Service 포트: ${(svc.spec?.ports ?? []).map((p: Obj) => p.port + (p.name ? `(${p.name})` : '')).join(', ')}. Ingress 의 포트는 Service 의 port(또는 이름)이지 컨테이너 포트가 아닙니다.`, nodes: [id, sid] });
			}
			edges.push({ from: id, to: sid, kind: 'route', label: `${b.short ?? b.path} :${b.port}`, broken: !svc });
		}
		for (const t of ing.spec?.tls ?? []) {
			if (!t.secretName) continue;
			const present = has('Secret', ns, t.secretName);
			const rid = key('k8s-secret', ns, t.secretName);
			add({ id: rid, kind: 'k8s-secret', label: `${nsLabel(ns)}${t.secretName}`, sub: `TLS Secret${present ? '' : ' · YAML 에 없음'}`, col: COL.res, ns, missing: !present, details: [['tls', (t.hosts ?? []).join(', ')]] });
			edges.push({ from: id, to: rid, kind: 'ref', label: 'tls' });
			if (!present && !ing.metadata?.annotations?.['cert-manager.io/cluster-issuer'] && !ing.metadata?.annotations?.['cert-manager.io/issuer']) issues.push({ level: 'info', title: `Ingress ${name}: TLS Secret ${t.secretName} 가 YAML 에 없음`, detail: '없으면 컨트롤러의 기본(자체 서명) 인증서가 나갑니다. cert-manager 를 쓰면 issuer 어노테이션을 넣으세요.', nodes: [id] });
		}
	}

	// HPA
	for (const h of byKind('HorizontalPodAutoscaler')) {
		const ns = nsOf(h);
		const t = h.spec?.scaleTargetRef ?? {};
		const id = key('hpa', ns, h.metadata?.name);
		add({ id, kind: 'hpa', label: `${nsLabel(ns)}${h.metadata?.name}`, sub: `HPA ${h.spec?.minReplicas ?? 1}~${h.spec?.maxReplicas}`, col: COL.hpa, ns, details: [['대상', `${t.kind}/${t.name}`]] });
		const target = workloads.find((w) => nsOf(w) === ns && w.kind === t.kind && w.metadata?.name === t.name);
		if (!target) {
			issues.push({ level: 'warning', title: `HPA ${h.metadata?.name}: 대상 ${t.kind}/${t.name} 가 YAML 에 없음`, detail: '클러스터에도 없으면 HPA 가 동작하지 않습니다 (FailedGetScale).', nodes: [id] });
			continue;
		}
		const wid = key('wl', ns, `${target.kind}/${target.metadata?.name}`);
		edges.push({ from: id, to: wid, kind: 'scale' });
		const cpuMetric = (h.spec?.metrics ?? []).some((m: Obj) => m.resource?.name === 'cpu') || h.spec?.targetCPUUtilizationPercentage;
		const noReq = (podSpec(target)?.containers ?? []).filter((c: Obj) => !c.resources?.requests?.cpu);
		if (cpuMetric && noReq.length) issues.push({ level: 'error', title: `HPA ${h.metadata?.name}: ${t.name} 에 CPU requests 가 없음`, detail: `CPU 사용률(%)은 requests 대비로 계산합니다. ${noReq.map((c: Obj) => c.name).join(', ')} 에 resources.requests.cpu 가 없으면 HPA 가 "missing request for cpu" 로 늘리지 않습니다.`, nodes: [id, wid] });
		if (target.spec?.replicas != null) issues.push({ level: 'info', title: `${t.name}: HPA 가 있는데 replicas 를 적음`, detail: 'kubectl apply 할 때마다 replicas 가 이 값으로 돌아가 HPA 가 늘린 수가 줄어듭니다. HPA 를 쓰면 Deployment 의 replicas 는 빼세요.', nodes: [wid] });
	}
	// 워크로드인데 Service 가 없는 것은 문제 아님. 이름 중복
	const seen = new Map<string, number>();
	for (const o of objs) {
		const k = `${o.kind}/${nsOf(o)}/${o.metadata?.name}`;
		seen.set(k, (seen.get(k) ?? 0) + 1);
	}
	for (const [k, n] of seen) if (n > 1) issues.push({ level: 'warning', title: `${k} 가 ${n}번`, detail: '같은 이름이 여러 번 있으면 마지막 것이 앞의 것을 덮어씁니다.', nodes: [] });
	return { kind: 'k8s', nodes, edges, issues: sortIssues(issues) };
}

const ORDER = { error: 0, warning: 1, info: 2 };
const sortIssues = (l: Issue[]) => l.sort((a, b) => ORDER[a.level] - ORDER[b.level]);

// ── 배치 ──
export type Placed = GNode & { x: number; y: number; w: number; h: number };
export function layout(g: Graph, opt = { colW: 260, nodeW: 186, gapY: 18 }): { nodes: Placed[]; width: number; height: number } {
	const cols = [...new Set(g.nodes.map((n) => n.col))].sort((a, b) => a - b);
	const colIdx = new Map(cols.map((c, i) => [c, i]));
	const placed = new Map<string, Placed>();
	const hOf = (n: GNode) => 44 + (n.chips?.length ? 18 : 0);
	// 열마다 이웃(앞 열)의 평균 위치로 정렬 → 선이 덜 꼬이게
	for (const c of cols) {
		const list = g.nodes.filter((n) => n.col === c);
		const score = (n: GNode) => {
			const ys = g.edges.filter((e) => e.to === n.id || e.from === n.id).map((e) => placed.get(e.to === n.id ? e.from : e.to)?.y).filter((y): y is number => y !== undefined);
			return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : Infinity;
		};
		const kindOrder = (n: GNode) => ['port', 'ingress', 'k8s-service', 'hpa', 'service', 'workload', 'network', 'volume', 'pvc', 'configmap', 'k8s-secret', 'secret', 'config', 'serviceaccount', 'bind'].indexOf(n.kind);
		list.sort((a, b) => score(a) - score(b) || kindOrder(a) - kindOrder(b) || a.label.localeCompare(b.label));
		let y = 30;
		for (const n of list) {
			const h = hOf(n);
			placed.set(n.id, { ...n, x: 20 + colIdx.get(c)! * opt.colW, y, w: opt.nodeW, h });
			y += h + opt.gapY;
		}
	}
	const all = [...placed.values()];
	return { nodes: all, width: 40 + Math.max(1, cols.length) * opt.colW - (opt.colW - opt.nodeW), height: Math.max(120, ...all.map((n) => n.y + n.h + 20)) };
}
