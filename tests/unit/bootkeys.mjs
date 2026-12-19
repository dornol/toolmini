// 시험 도우미: 설정 키가 그 Boot 버전 메타데이터(boot-meta.ts)에 있고 deprecated 가 아닌지
import { KEYS, MAPS, VERSIONS } from '../../src/lib/boot-meta.ts';

/** 세대 → 검사할 VERSIONS 번호. 3.x 는 3.1 이상 기준 (SSL bundle·spring.data.redis.ssl.enabled 가 3.1 부터) */
export const IDX = {
	'2.7': [0],
	3: [VERSIONS.indexOf(VERSIONS.find((v) => v.startsWith('3.1.'))), VERSIONS.findLastIndex((v) => v.startsWith('3.'))],
	4: [VERSIONS.findIndex((v) => v.startsWith('4.')), VERSIONS.length - 1]
};

/** 세대 안 일부 버전에서만 바뀐 이름이라 옛 키를 일부러 쓰는 것 (경고 수준 deprecation 만 봐준다) */
const ALLOW_WARNING = new Set(['server.forward-headers-strategy']);

export function keyProblem(key, vi) {
	const map = Object.keys(MAPS).find((m) => key.startsWith(m + '.'));
	if (map) {
		const k = KEYS[map];
		if (k && (vi < k[0] || vi > k[1])) return `${key}: 맵 ${map} 가 ${VERSIONS[vi]} 에 없음`;
		return MAPS[map] >= vi ? null : `${key}: 맵 ${map} 가 ${VERSIONS[vi]} 에 없음`;
	}
	const k = KEYS[key];
	if (!k) return `${key}: 메타데이터에 없음`;
	if (vi < k[0] || vi > k[1]) return `${key}: ${VERSIONS[vi]} 에 없음`;
	// deprecation: [처음, 마지막, 수준, 대체 키, 이유, since, 표시 시작 버전, error 버전]
	if (k[2] !== undefined && k[2] !== 0 && vi >= (k[6] ?? 0) && !(k[2] === 1 && ALLOW_WARNING.has(key))) return `${key}: ${VERSIONS[vi]} 에서 deprecated (${k[3] ?? ''})`;
	return null;
}

/** 세대별로 만든 Entry 목록의 문제 */
export function entryProblems(label, boot, entries) {
	const bad = [];
	for (const vi of IDX[boot]) for (const e of entries) {
		const p = keyProblem(e.key, vi);
		if (p) bad.push(`${label}/${boot}: ${p}`);
	}
	return bad;
}
