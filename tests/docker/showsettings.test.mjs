import { it } from 'vitest';
// -XshowSettings 읽기(showsettings.ts)를 지금 만든 출력으로: tests/fixtures/showsettings/make.sh 를 임시 폴더에서 다시 돌려 (지금 Docker 호스트의 메모리·CPU)
// 한도·JDK 를 읽고, 그 한도로 jvm.ts 가 계산한 MaxHeapSize·GC 가 실제 JVM 과 같고, 찍는 값(Serial 은 생존 공간을 뺌)이 Max. Heap Size 와 같은지
import assert from 'node:assert/strict';
import { remake } from './remake.mjs';
import { parseShowSettings, shownHeap, sameShown } from '../../src/lib/showsettings.ts';
import * as J from '../../src/lib/jvm.ts';

it('JDK 17·21·25 × 한도 5가지를 지금 다시 띄운 출력', () => {
	remake('showsettings', ['make.sh'], ({ read, list }) => {
		const [host, hostCpus] = read('host.txt').trim().split(' ').map(Number);
		let n = 0;
		for (const f of list(/./).filter((f) => f.endsWith('.flags'))) {
			const [, jdk, name] = /^(\d+)-(.+)\.flags$/.exec(f);
			const flags = read(f);
			const maxHeap = +/MaxHeapSize\s+=\s+(\d+)/.exec(flags)[1];
			const gc = /UseSerialGC\s+=\s+true/.test(flags) ? 'Serial' : 'G1';
			const all = parseShowSettings(read(`${jdk}-${name}.all.txt`));
			assert.equal(all.jdk, +jdk, f);
			const e = J.ergonomics({ jdk: +jdk, mem: all.memLimit ?? null, host, cpus: all.cpus, hostCpus });
			assert.deepEqual([e.maxHeap, e.gc], [maxHeap, gc], `${jdk}-${name}`);
			assert.ok(sameShown(all.maxHeapShown, shownHeap(e.maxHeap, e.gc)), `${jdk}-${name}: ${all.maxHeapShown}`);
			n++;
		}
		assert.equal(n, 15);
	});
}, 1800000);
