// matrix.json(실제 JDK 결과) → src/lib/jvmflags-data.ts (앱이 싣는 표)
//   옵션 하나인 줄 → MATRIX[열쇠]
//   -XX:+UnlockExperimentalVMOptions <옵션> → MATRIX[옵션].unlocked (실험 옵션을 먼저 풀었을 때)
//   <GC 고르기> <그 GC 의 옵션> (NEEDS: -XX:+UseZGC -XX:+ZGenerational) → MATRIX[뒤 옵션]
//   그 밖의 여러 옵션 줄(옵션끼리 부딪침)은 표에 넣지 않고 시험(tests/unit/jvmflags.test.mjs)이 crossChecks 와 맞춘다
// 사용: node_modules/.bin/jiti tests/fixtures/jvmflags/gen.mjs
import fs from 'node:fs';
import { parseFlag } from '../../../src/lib/jvmflags.ts';

const here = new URL('./', import.meta.url);
const M = JSON.parse(fs.readFileSync(new URL('matrix.json', here), 'utf8'));
const versions = fs.readFileSync(new URL('versions.txt', here), 'utf8').trim().split('\n').map((l) => l.replace(/^(\d+) \S+ openjdk version "([^"]+)".*$/, '$1:$2'));
const row = (r) => Object.fromEntries(Object.entries(r).map(([j, [s, m]]) => [j, [s, m]]));
const out = {};
// 그 GC 를 골라야 뜻이 있는 옵션: GC 와 함께 넘긴 줄이 그 옵션의 판정
const NEEDS = { 'XX:ZGenerational': 'XX:UseZGC' };
for (const [line, r] of Object.entries(M)) {
	const fs_ = line.replace(/--(add-opens|add-exports) /g, '--$1=').split(/\s+/).map((w, i) => parseFlag(w, i));
	if (fs_.some((f) => !f)) throw new Error('모르는 줄 ' + line);
	if (fs_.length === 1) (out[fs_[0].key] ??= {}).row = row(r);
	else if (fs_.length === 2 && fs_[0].key === 'XX:UnlockExperimentalVMOptions') (out[fs_[1].key] ??= {}).unlocked = row(r);
	else if (fs_.length === 2 && NEEDS[fs_[1].key] === fs_[0].key) (out[fs_[1].key] ??= {}).row = row(r);
}
const data = Object.fromEntries(Object.entries(out).filter(([, v]) => v.row).map(([k, v]) => [k, { ...v.row, ...(v.unlocked ? { unlocked: v.unlocked } : {}) }]));
// 힙 밖: GC 가 힙 크기에 따라 잡는 자리 (make-native.sh → native.json, -Xms=-Xmx 로 힙을 다 잡은 뒤의 NMT 「GC」 reserved)
// ZGC 는 JDK 마다 NMT 가 세는 곳이 달라(17·21 은 가상 주소 8GB, 25 는 거의 0) 싣지 않는다
const N = JSON.parse(fs.readFileSync(new URL('native.json', here), 'utf8'));
const GCN = { '-XX:+UseSerialGC': 'Serial', '-XX:+UseParallelGC': 'Parallel', '-XX:+UseG1GC': 'G1', '-XX:+UseShenandoahGC': 'Shenandoah' };
const gcNative = {};
for (const r of N) {
	const g = GCN[r.opts];
	if (!g || r.error) continue;
	((gcNative[r.jdk] ??= {})[g] ??= []).push([r.heap, r.gcNmt[0]]);
}
const ts = `// tests/fixtures/jvmflags/gen.mjs 가 만든 파일 (손대지 말 것): Temurin JDK 에서 \`java <옵션> -version\` 을 돌린 결과
// [상태, 경고 첫 줄·오류 두 줄]. unlocked: -XX:+UnlockExperimentalVMOptions 를 앞에 넣었을 때
export type Cell = ['ok' | 'warn' | 'error', string];
export type Row = Record<8 | 11 | 17 | 21 | 25, Cell> & { unlocked?: Record<8 | 11 | 17 | 21 | 25, Cell> };
export const MATRIX_VERSIONS: string[] = ${JSON.stringify(versions)};
export const MATRIX: Record<string, Row> = ${JSON.stringify(data, null, '\t')};
// [최대 힙, GC 자리 바이트] — CPU 2개, Temurin x86-64
export const GC_NATIVE: Record<number, Record<string, [string, number][]>> = ${JSON.stringify(gcNative)};
`;
fs.writeFileSync(new URL('../../../src/lib/jvmflags-data.ts', here), ts);
console.log(Object.keys(data).length, '옵션');
