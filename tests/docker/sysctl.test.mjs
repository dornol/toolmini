import { it } from 'vitest';
// 커널 설정 읽기(sysctl.ts)를 지금 찍은 출력으로: tests/fixtures/sysctl/make.sh 를 임시 폴더에서 다시 돌려 (배포판 다섯 × 경우 둘)
// sysctl -a · sysctl <키...> 의 값이 같은 순간의 /proc/sys 와 같고, --sysctl 로 건 나쁜 값에만 알림이 나오는지
import assert from 'node:assert/strict';
import { remake } from './remake.mjs';
import { parseSysctl, sysctlHints } from '../../src/lib/sysctl.ts';
import { detect } from '../../src/lib/detect.ts';

it('지금 다시 찍은 sysctl (배포판 다섯 × 경우 둘)', () => {
	remake('sysctl', ['make.sh'], ({ read, list }) => {
		const answers = list(/\.answer\.txt$/);
		assert.equal(answers.length, 10);
		for (const af of answers) {
			const [d, c] = af.replace('.answer.txt', '').match(/^(.+)\.(bad|good)$/).slice(1);
			const a = read(af).trim().split('\n').map((l) => [l.slice(0, l.indexOf(' ')), l.slice(l.indexOf(' ') + 1)]);
			for (const f of ['sysctl-a', 'sysctl-keys']) {
				const t = read(`${d}.${c}.${f}.txt`);
				const s = parseSysctl(t);
				for (const [k, v] of a) assert.equal(s.values.get(k), v, `${d} ${c} ${f} ${k}`);
				assert.equal(detect(t)[0].target, 'sysctl', `${d} ${c} ${f}`);
				const t4 = sysctlHints(s).map((h) => h.title).filter((x) => /somaxconn|SYN 대기열|나가는 포트|keepalive/.test(x));
				assert.equal(t4.length, c === 'bad' ? 4 : 0, `${d} ${c} ${f} ${t4}`);
			}
		}
	});
}, 1800000);
