// OpenRewrite patch 가 바꾼 원래 줄과 bootupgrade.ts 가 짚은 줄을 파일마다 맞춘다
import fs from 'node:fs';
import { analyze } from '../../../src/lib/bootupgrade.ts';

const BOOT = new URL('../boot/', import.meta.url);
export const FILES = [
	{ name: 'pom.xml', path: 'pom.xml', text: fs.readFileSync(new URL('./pom.xml', import.meta.url), 'utf8') },
	{ name: 'LegacyConfig.java', path: 'src/main/java/com/example/legacy/LegacyConfig.java', text: fs.readFileSync(new URL('LegacyConfig.java', BOOT), 'utf8') },
	{ name: 'application.yml', path: 'src/main/resources/application.yml', text: fs.readFileSync(new URL('legacy.yml', BOOT), 'utf8') },
	{ name: 'spring.factories', path: 'src/main/resources/META-INF/spring.factories', text: fs.readFileSync(new URL('spring.factories', BOOT), 'utf8') }
];

/** patch 에서 파일마다 지운(바꾼) 원래 줄 번호와 새로 만든 파일 */
export function patchLines(patch) {
	const removed = {};
	const created = [];
	let file, old;
	for (const l of patch.split('\n')) {
		let m;
		if ((m = /^diff --git a\/(\S+) b\//.exec(l))) (file = m[1]), (removed[file] ??= []);
		else if (l.startsWith('new file')) created.push(file);
		else if ((m = /^@@ -(\d+)/.exec(l))) old = +m[1];
		else if (l.startsWith('---') || l.startsWith('+++')) continue;
		else if (old !== undefined && l.startsWith('-')) removed[file].push(old++);
		else if (old !== undefined && l.startsWith(' ')) old++;
	}
	return { removed, created };
}

export function compare(patch, to) {
	const r = analyze(FILES.map(({ name, text }) => ({ name, text })), '2.7', to);
	const { removed, created } = patchLines(patch);
	const rows = [];
	for (const f of FILES) {
		const lines = f.text.split('\n');
		const ours = new Map();
		for (const i of r.issues.filter((x) => x.file === f.name)) ours.set(i.line, [...(ours.get(i.line) ?? []), i.kind]);
		const theirs = new Set(removed[f.path] ?? []);
		for (const n of [...new Set([...theirs, ...ours.keys()])].sort((a, b) => a - b))
			rows.push({ file: f.name, line: n, text: lines[n - 1]?.trim(), openrewrite: theirs.has(n), ours: ours.get(n) ?? [] });
	}
	return { rows, created };
}

if (process.argv[1]?.endsWith('compare.mjs')) {
	const [patch, to] = process.argv.slice(2);
	const { rows, created } = compare(fs.readFileSync(patch, 'utf8'), to);
	for (const x of rows) console.log(x.openrewrite ? 'OR' : '  ', x.ours.length ? 'US' : '  ', x.file, x.line, x.text, x.ours.join(','));
	console.log('created', created);
}
