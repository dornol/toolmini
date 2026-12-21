// samples/*.json 마다 codegen.ts 로 코드를 만들어 실제 컴파일러에 넣을 자리에 둔다 (make.sh 가 부른다)
// jiti gen.mjs <작업 폴더>
//   jvm/src/main/kotlin/s/<변형>/<예제>.kt  (kj: Kotlin+Jackson, kx: Kotlin+kotlinx.serialization)
//   jvm/src/main/java/s/jj/<예제>/Root.java  (Java record + Jackson)
//   ts/<예제>.ts (인터페이스 + 예제 값을 그 타입에 대입), go/<예제>/main.go·root.go
import fs from 'node:fs';
import path from 'node:path';
import { generate, DEFAULT_OPTIONS } from '../../../src/lib/codegen.ts';

const here = new URL('.', import.meta.url).pathname;
const W = process.argv[2];
const samples = fs.readdirSync(path.join(here, 'samples')).filter((f) => f.endsWith('.json')).sort();
const pkg = (n) => n.replace(/\.json$/, '').replace(/-/g, '_');
const put = (f, s) => (fs.mkdirSync(path.dirname(path.join(W, f)), { recursive: true }), fs.writeFileSync(path.join(W, f), s));
const notes = {};

for (const f of samples) {
	const json = fs.readFileSync(path.join(here, 'samples', f), 'utf8');
	const p = pkg(f);
	const gen = (lang, annotations = 'jackson') => {
		const r = generate(json, { ...DEFAULT_OPTIONS, lang, annotations, root: 'Root' });
		notes[`${p}.${lang}.${annotations}`] = r.notes;
		return r.code;
	};
	put(`jvm/src/main/kotlin/s/kj/${p}/Root.kt`, `package s.kj.${p}\n\n` + gen('kotlin'));
	put(`jvm/src/main/kotlin/s/kx/${p}/Root.kt`, `package s.kx.${p}\n\n` + gen('kotlin', 'kotlinx'));
	put(`jvm/src/main/java/s/jj/${p}/Root.java`, `package s.jj.${p};\n\n` + gen('java'));
	const arr = json.trimStart().startsWith('[');
	put(`ts/${p}.ts`, gen('typescript') + `\nexport const data: ${arr ? 'Root[]' : 'Root'} = ${json.trim()};\n`);
	put(`go/${p}/root.go`, 'package main\n\n' + gen('go'));
	put(
		`go/${p}/main.go`,
		`package main\n\nimport (\n\t"encoding/json"\n\t"os"\n)\n\n// 모르는 키가 있으면 실패, 읽은 값을 다시 JSON 으로\nfunc main() {\n\td := json.NewDecoder(os.Stdin)\n\td.DisallowUnknownFields()\n\tvar v ${arr ? '[]Root' : 'Root'}\n\tif err := d.Decode(&v); err != nil {\n\t\tos.Stdout.WriteString("ERROR " + err.Error())\n\t\treturn\n\t}\n\tb, _ := json.Marshal(v)\n\tos.Stdout.Write(b)\n}\n`
	);
}
fs.writeFileSync(path.join(W, 'samples.txt'), samples.map(pkg).join('\n') + '\n');
fs.writeFileSync(path.join(W, 'notes.json'), JSON.stringify(notes, null, 1) + '\n');
