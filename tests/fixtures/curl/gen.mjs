// cases.txt 의 curl 명령을 curl.ts 로 바꾼 코드를 runner 별 폴더에 쓴다 (run.sh 의 두 번째 인자). vitest 안에서 부른다
import fs from 'node:fs';
import path from 'node:path';
import * as C from '../../../src/lib/curl.ts';

export const CASES = fs
	.readFileSync(new URL('./cases.txt', import.meta.url), 'utf8')
	.split('\n')
	.filter((l) => l && !l.startsWith('#'))
	.map((l) => ({ id: l.slice(0, l.indexOf('|')), cmd: l.slice(l.indexOf('|') + 1) }));

const javaWrap = (cls, code) => {
	const lines = code.split('\n');
	const imports = lines.filter((l) => l.startsWith('import '));
	const body = lines.filter((l) => !l.startsWith('import '));
	return `${imports.join('\n')}\n\npublic class ${cls} {\n    public static void main(String[] args) throws Exception {\n${body.join('\n')}\n    }\n}\n`;
};
const javaMain = (ids) => `public class Main {
    public static void main(String[] args) throws Exception {
        java.net.http.HttpClient ctl = java.net.http.HttpClient.newHttpClient();
        String[] ids = { ${ids.map((id) => JSON.stringify(id)).join(', ')} };
        for (int i = 0; i < ids.length; i++) {
            ctl.send(java.net.http.HttpRequest.newBuilder(java.net.URI.create("http://capture:8081/case/" + ids[i])).POST(java.net.http.HttpRequest.BodyPublishers.noBody()).build(), java.net.http.HttpResponse.BodyHandlers.discarding());
            try {
                Class.forName("C" + i).getMethod("main", String[].class).invoke(null, (Object) new String[0]);
            } catch (java.lang.reflect.InvocationTargetException e) {
                System.out.println(ids[i] + " ERR " + e.getCause());
            }
        }
    }
}
`;

/** 생성 코드를 dir/{fetch,python,java,spring6,spring7} 에 쓰고 사례 목록을 돌려준다 */
export function writeGen(dir, opts = { jsonObject: true }) {
	const reqs = CASES.map((c) => ({ ...c, req: C.parseCurl(c.cmd) }));
	const w = (sub, name, text) => {
		fs.mkdirSync(path.join(dir, sub), { recursive: true });
		fs.writeFileSync(path.join(dir, sub, name), text);
	};
	const ids = reqs.map((r) => r.id);
	for (const r of reqs) {
		w('fetch', `${r.id}.mjs`, C.toFetch(r.req, opts) + '\n');
		w('python', `${r.id.replace(/-/g, '_')}.py`, C.toPythonRequests(r.req, opts) + '\n');
	}
	w('fetch', 'driver.mjs', `const ids = ${JSON.stringify(ids)};\nfor (const id of ids) {\n  await fetch('http://capture:8081/case/' + id, { method: 'POST' });\n  try { await import('./' + id + '.mjs'); } catch (e) { console.log(id, 'ERR', e.message); }\n}\n`);
	w('python', 'driver.py', `import urllib.request\nfor i in ${JSON.stringify(ids)}:\n    urllib.request.urlopen(urllib.request.Request('http://capture:8081/case/' + i, method='POST'))\n    f = i.replace('-', '_') + '.py'\n    try:\n        exec(compile(open(f, encoding='utf-8').read(), f, 'exec'), {'__name__': '__main__'})\n    except Exception as e:\n        print(i, 'ERR', type(e).__name__, e)\n`);
	reqs.forEach((r, i) => {
		w('java', `C${i}.java`, javaWrap(`C${i}`, C.toJavaHttpClient(r.req, opts)));
		for (const s of ['spring6', 'spring7']) w(s, `C${i}.java`, javaWrap(`C${i}`, C.toSpringRestClient(r.req, opts)));
	});
	for (const s of ['java', 'spring6', 'spring7']) w(s, 'Main.java', javaMain(ids));
	return reqs;
}
