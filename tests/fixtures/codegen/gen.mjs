// samples/*.json 마다 codegen.ts 로 코드를 만들어 실제 컴파일러에 넣을 자리에 둔다 (make.sh 가 부른다)
// jiti gen.mjs <작업 폴더>
//   jvm/src/main/kotlin/s/<변형>/<예제>.kt  (kj: Kotlin+Jackson, kx: Kotlin+kotlinx.serialization)
//   jvm/src/main/java/s/jj/<예제>/Root.java  (Java record + Jackson)
//   ts/<예제>.ts (인터페이스 + 예제 값을 그 타입에 대입), go/<예제>/main.go·root.go
//   zod/<예제>.ts (스키마 + 예제 값을 z.infer 타입에 대입), zod/run.ts (parse 하고 다시 쓰기)
//   rust/src/s_<예제>.rs·main.rs (serde_json 으로 읽고 다시 쓰기), cs/S_<예제>.cs·Program.cs (System.Text.Json, 모르는 키는 실패)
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
	put(`zod/${p}.ts`, gen('zod') + `\nexport const data: ${arr ? 'Root[]' : 'Root'} = ${json.trim()};\n`);
	put(`rust/src/s_${p}.rs`, gen('rust'));
	// 클래스 이름이 예제마다 같아(Root) 네임스페이스로 나눈다: using 뒤, 첫 클래스 앞
	put(`cs/S_${p}.cs`, gen('csharp').replace(/^public class /m, `namespace S.${p};\n\npublic class `));
	put(
		`go/${p}/main.go`,
		`package main\n\nimport (\n\t"encoding/json"\n\t"os"\n)\n\n// 모르는 키가 있으면 실패, 읽은 값을 다시 JSON 으로\nfunc main() {\n\td := json.NewDecoder(os.Stdin)\n\td.DisallowUnknownFields()\n\tvar v ${arr ? '[]Root' : 'Root'}\n\tif err := d.Decode(&v); err != nil {\n\t\tos.Stdout.WriteString("ERROR " + err.Error())\n\t\treturn\n\t}\n\tb, _ := json.Marshal(v)\n\tos.Stdout.Write(b)\n}\n`
	);
}
const names = samples.map((f) => [f, pkg(f), fs.readFileSync(path.join(here, 'samples', f), 'utf8').trimStart().startsWith('[')]);
put(
	'zod/run.ts',
	`import fs from 'node:fs';\nimport { z } from 'zod';\n${names.map(([, p]) => `import * as ${p} from './${p}.ts';`).join('\n')}\n\nconst [dir, out] = process.argv.slice(2);\nfs.mkdirSync(out, { recursive: true });\nfunction run(schema: z.ZodType, f: string): string {\n\tconst r = schema.safeParse(JSON.parse(fs.readFileSync(\`\${dir}/\${f}\`, 'utf8')));\n\treturn r.success ? JSON.stringify(r.data) : 'ERROR ' + r.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; ');\n}\n${names.map(([f, p, arr]) => `fs.writeFileSync(\`\${out}/${p}.json\`, run(${arr ? `z.array(${p}.Root)` : `${p}.Root`}, '${f}'));`).join('\n')}\n`
);
put(
	'rust/src/main.rs',
	`${names.map(([, p]) => `mod s_${p};`).join('\n')}\n\nuse std::fs;\n\nfn run<T: serde::de::DeserializeOwned + serde::Serialize>(input: &str) -> String {\n    match serde_json::from_str::<T>(input) {\n        Ok(v) => serde_json::to_string(&v).unwrap(),\n        Err(e) => format!("ERROR {e}"),\n    }\n}\n\nfn main() {\n    let a: Vec<String> = std::env::args().collect();\n    fs::create_dir_all(&a[2]).unwrap();\n${names.map(([f, p, arr]) => `    fs::write(format!("{}/${p}.json", a[2]), run::<${arr ? `Vec<s_${p}::Root>` : `s_${p}::Root`}>(&fs::read_to_string(format!("{}/${f}", a[1])).unwrap())).unwrap();`).join('\n')}\n}\n`
);
put(
	'cs/Program.cs',
	`using System.Text.Encodings.Web;\nusing System.Text.Json;\nusing System.Text.Json.Serialization;\n\nvar opts = new JsonSerializerOptions { UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };\nstring Run<T>(string f)\n{\n    try { return JsonSerializer.Serialize(JsonSerializer.Deserialize<T>(File.ReadAllText(Path.Combine(args[0], f)), opts), opts); }\n    catch (Exception e) { return "ERROR " + e.Message; }\n}\nDirectory.CreateDirectory(args[1]);\n${names.map(([f, p, arr]) => `File.WriteAllText(Path.Combine(args[1], "${p}.json"), Run<${arr ? `List<S.${p}.Root>` : `S.${p}.Root`}>("${f}"));`).join('\n')}\n`
);
fs.writeFileSync(path.join(W, 'samples.txt'), samples.map(pkg).join('\n') + '\n');
fs.writeFileSync(path.join(W, 'notes.json'), JSON.stringify(notes, null, 1) + '\n');
