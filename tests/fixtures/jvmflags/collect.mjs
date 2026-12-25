// make.sh 가 JDK 마다 남긴 r-<JDK>.tsv 를 옵션 × JDK 표로: { "<옵션 줄>": { "8": ["ok"|"warn"|"error", "경고 첫 줄·오류 두 줄", 최대 힙(PrintCommandLineFlags 를 넘긴 줄만)], ... } }
// 경고·오류 문구의 숫자 주소·pid 같은 기계마다 다른 것은 없다 (-version 만 돌림)
import fs from 'node:fs';
import path from 'node:path';

const [dir, out, ...jdks] = process.argv.slice(2);
const m = {};
for (const v of jdks) {
	for (const line of fs.readFileSync(path.join(dir, `r-${v}.tsv`), 'utf8').split('\n')) {
		if (!line) continue;
		const [flag, status, msg = '', heap = ''] = line.split('\t');
		// 통합 로깅 경고 앞의 [0.009s] 는 JVM 가동 시간이라 돌릴 때마다 다르다
		const text = msg.trim().replace(/^\[\d+\.\d+s\]/, '');
		(m[flag] ??= {})[v] = heap ? [status, text, +heap.split('=')[1]] : [status, text];
	}
}
fs.writeFileSync(out, JSON.stringify(m, null, 1) + '\n');
console.log(Object.keys(m).length, '옵션 ×', jdks.length, 'JDK');
