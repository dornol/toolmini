/**
 * 코드 생성용 이름 바꾸기: JSON 키·테이블·컬럼 이름 → 클래스·필드 이름.
 * user_id · user-id · userId · UserID 를 모두 같은 낱말 [user, id] 로 나눈 뒤 다시 붙인다.
 */

/** 낱말로 나누기: 구분자(_ - 공백 .), 소문자→대문자 경계, 연속 대문자 뒤 소문자(HTTPServer → HTTP Server) */
export function words(s: string): string[] {
	return s
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		// 대문자 뒤가 「대문자+소문자」면 그 사이에 띄운다. ([A-Z]+)([A-Z][a-z]) 와 같은 결과지만, 소문자가 안 나오는 긴 대문자 줄에서 자리마다 끝까지 훑지 않는다
		.replace(/([A-Z])(?=[A-Z][a-z])/g, '$1 ')
		.split(/[^A-Za-z0-9]+/)
		.filter(Boolean)
		.map((w) => w.toLowerCase());
}

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

/** 숫자로 시작하면 앞에 _ (식별자가 숫자로 시작할 수 없다) */
const safeStart = (s: string) => (/^[0-9]/.test(s) ? '_' + s : s);

export function pascal(s: string): string {
	const w = words(s);
	return safeStart(w.length ? w.map(cap).join('') : 'Value');
}

export function camel(s: string): string {
	const w = words(s);
	if (!w.length) return 'value';
	return safeStart(w[0] + w.slice(1).map(cap).join(''));
}

/** Go 의 관례: ID·URL 같은 약어는 모두 대문자. staticcheck(ST1003) 2025.1.1 의 기본 목록 전부와 jwt·os·csrf·cidr */
const INITIALISMS = new Set(['acl', 'amqp', 'api', 'ascii', 'cpu', 'css', 'db', 'dns', 'eof', 'gid', 'guid', 'html', 'http', 'https', 'id', 'ip', 'json', 'qps', 'ram', 'rpc', 'rtp', 'sip', 'sla', 'smtp', 'sql', 'ssh', 'tcp', 'tls', 'ts', 'ttl', 'udp', 'ui', 'uid', 'uri', 'url', 'utf8', 'uuid', 'vm', 'xml', 'xmpp', 'xsrf', 'xss', 'jwt', 'os', 'csrf', 'cidr']);
export function goName(s: string): string {
	const w = words(s);
	if (!w.length) return 'Value';
	const out = w.map((x) => (INITIALISMS.has(x) ? x.toUpperCase() : cap(x))).join('');
	return /^[0-9]/.test(out) ? 'X' + out : out;
}

const IRREGULAR: Record<string, string> = {
	people: 'person', children: 'child', men: 'man', women: 'woman', mice: 'mouse', geese: 'goose', feet: 'foot', teeth: 'tooth', oxen: 'ox', quizzes: 'quiz',
	indices: 'index', matrices: 'matrix', vertices: 'vertex', criteria: 'criterion', statuses: 'status',
	analyses: 'analysis', axes: 'axis', crises: 'crisis', theses: 'thesis', diagnoses: 'diagnosis', synopses: 'synopsis', hypotheses: 'hypothesis', parentheses: 'parenthesis',
	aliases: 'alias', gases: 'gas', canvases: 'canvas', biases: 'bias', atlases: 'atlas',
	halves: 'half', knives: 'knife', wives: 'wife', lives: 'life', leaves: 'leaf', wolves: 'wolf', shelves: 'shelf', selves: 'self', thieves: 'thief', loaves: 'loaf', calves: 'calf',
	heroes: 'hero', potatoes: 'potato', tomatoes: 'tomato', echoes: 'echo', vetoes: 'veto', torpedoes: 'torpedo'
};
/** 셀 수 없거나 단수·복수가 같은 낱말 */
const SAME = new Set(['data', 'news', 'series', 'species', 'info', 'information', 'metadata', 'media', 'equipment', 'feedback', 'settings', 'status', 'analysis', 'address', 'access', 'process', 'class', 'business', 'canvas', 'gas', 'alias', 'chassis', 'axis', 'basis', 'thesis', 'crisis']);
/** -us 로 끝나는 단수 (나머지 -us 는 menus·skus 처럼 복수로 본다). -ous·-ius·-eus 는 늘 단수 */
const US_SINGULAR = new Set(['bus', 'plus', 'minus', 'onus', 'opus', 'corpus', 'campus', 'virus', 'bonus', 'census', 'cactus', 'focus', 'nexus', 'consensus', 'prospectus', 'syllabus', 'apparatus', 'octopus', 'fungus', 'chorus', 'lotus', 'abacus', 'exodus', 'sinus', 'thesaurus', 'circus', 'citrus', 'walrus', 'hiatus', 'impetus', 'platypus', 'uterus', 'stimulus', 'surplus', 'bogus', 'versus', 'stylus']);
const usSingular = (w: string) => US_SINGULAR.has(w) || /(ous|ius|eus)$/.test(w);

/** -ie 로 끝나는 낱말 (movies → movie, categories → category 와 다르게) */
const IE_WORDS = new Set(['movies', 'cookies', 'zombies', 'rookies', 'calories', 'pies', 'ties', 'lies', 'selfies', 'genies', 'prairies', 'aunties', 'goalies', 'hoodies', 'freebies', 'newbies', 'techies', 'smoothies']);

/** 영어 복수형 → 단수형 (마지막 낱말만). 모르는 말은 그대로 */
export function singular(word: string): string {
	const m = /^(.*?)([A-Za-z]+)$/.exec(word);
	if (!m) return word;
	const [, head, last] = m;
	const lower = last.toLowerCase();
	const keepCase = (s: string) => (last[0] === last[0].toUpperCase() ? cap(s) : s);
	let one: string;
	if (IRREGULAR[lower]) one = IRREGULAR[lower];
	// 모음 없는 약어(sms·gps·dns)도 그대로
	else if (SAME.has(lower) || usSingular(lower) || lower.length < 3 || !/[aeiouy]/.test(lower)) one = lower;
	else if (IE_WORDS.has(lower)) one = lower.slice(0, -1);
	else if (/ies$/.test(lower) && lower.length > 4) one = lower.slice(0, -3) + 'y';
	else if (/(ss|x|z|ch|sh)es$/.test(lower) || (/uses$/.test(lower) && US_SINGULAR.has(lower.slice(0, -2)))) one = lower.slice(0, -2);
	else if (/[^s]s$/.test(lower) && !/(ss|is)$/.test(lower)) one = lower.slice(0, -1);
	else one = lower;
	return head + keepCase(one);
}

/** 테이블 이름 → 엔티티 이름: 흔한 접두어(tb_, tbl_, t_)를 빼고 단수형 PascalCase */
export function entityName(table: string): string {
	const bare = table.replace(/^(tbl?|t)_(?=[a-z])/i, '');
	const w = words(bare);
	if (!w.length) return 'Entity';
	w[w.length - 1] = singular(w[w.length - 1]);
	return pascal(w.join('_'));
}

/** Kotlin 의 하드 키워드: 생성자 프로퍼티 이름으로 못 쓰는 말 (Kotlin 2.5 컴파일러로 확인. open·data·value 같은 소프트 키워드는 쓸 수 있다) */
export const KOTLIN_KEYWORDS = new Set(['as', 'break', 'class', 'continue', 'do', 'else', 'false', 'for', 'fun', 'if', 'in', 'interface', 'is', 'null', 'object', 'package', 'return', 'super', 'this', 'throw', 'true', 'try', 'typealias', 'typeof', 'val', 'var', 'when', 'while']);
/** Java 예약어와 리터럴 (javax.lang.model.SourceVersion.isKeyword). var·record·yield·sealed·permits 는 문맥 키워드라 필드·변수 이름으로 쓸 수 있다 */
export const JAVA_KEYWORDS = new Set(['abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float', 'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long', 'native', 'new', 'package', 'private', 'protected', 'public', 'return', 'short', 'static', 'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'try', 'void', 'volatile', 'while', 'true', 'false', 'null', '_']);

/** 언어의 예약어와 겹치면 쓸 수 있는 이름으로 (Kotlin 은 `백틱`, Java 는 뒤에 _) */
export function kotlinIdent(name: string): string {
	return KOTLIN_KEYWORDS.has(name) ? '`' + name + '`' : name;
}
export function javaIdent(name: string): string {
	return JAVA_KEYWORDS.has(name) ? name + '_' : name;
}
