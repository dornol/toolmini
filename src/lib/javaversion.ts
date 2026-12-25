/**
 * java -version (stderr) · java --version (stdout) 출력 읽기: 버전·배포판·VM.
 * 정답: tests/fixtures/javaversion/make.sh 가 Temurin 8·11·17·21·25, Corretto 8·21, Zulu 17, Liberica 21, Semeru 17, SapMachine 21,
 * Microsoft 21, GraalVM CE 21 이미지에서 찍은 출력과, 같은 JVM 의 -XshowSettings:properties 의 java.version
 *  - 첫 줄 「openjdk version "21.0.13.1" 2026-11-17 LTS」 (-version), 「openjdk 21.0.13.1 2026-11-17 LTS」 (--version), Java 8 은 날짜 없이 「"1.8.0_514"」
 *  - 둘째 줄에 배포판: 「Temurin-21…」 「(Temurin)(build …」 「Corretto-…」 「Zulu17…」 「SapMachine」 「Microsoft-…」 「GraalVM CE」 「IBM Semeru Runtime」. Liberica 는 이름이 없다
 *  - Semeru 는 VM 이 HotSpot 이 아니라 Eclipse OpenJ9
 */
export type JavaVersion = { version: string; date: string | null; lts: boolean; vendor: string | null; vm: string; openj9: boolean };

const FIRST = /^(?:openjdk|java) (?:version )?"?(\d+(?:[._]\d+)*(?:[+-][\w.+-]*)?)"?(?: (\d{4}-\d{2}-\d{2}))?( LTS)?\s*$/;
const VENDORS: [RegExp, string][] = [
	[/Temurin/, 'Eclipse Temurin'],
	[/Corretto/, 'Amazon Corretto'],
	[/\bZulu/, 'Azul Zulu'],
	[/SapMachine/, 'SapMachine'],
	[/Microsoft-/, 'Microsoft Build of OpenJDK'],
	[/GraalVM/, 'GraalVM'],
	[/Semeru/, 'IBM Semeru'],
	[/Oracle GraalVM|Java\(TM\) SE/, 'Oracle']
];

export function isJavaVersion(text: string): boolean {
	const lines = text.trim().split(/\r?\n/);
	return lines.length >= 2 && lines.length <= 8 && FIRST.test(lines[0].trim()) && /Runtime Environment|Runtime Open Edition|Semeru Runtime/.test(lines[1]);
}

export function parseJavaVersion(text: string): JavaVersion | null {
	if (!isJavaVersion(text)) return null;
	const lines = text.trim().split(/\r?\n/).map((l) => l.trim());
	const m = FIRST.exec(lines[0])!;
	const vendor = VENDORS.find(([re]) => re.test(lines[1]))?.[1] ?? (/^java /.test(lines[0]) ? 'Oracle' : null);
	const vmLine = lines[2] ?? '';
	const openj9 = /OpenJ9/.test(vmLine);
	return { version: m[1], date: m[2] ?? null, lts: !!m[3] || /-LTS\b/.test(lines[1]), vendor, vm: openj9 ? 'Eclipse OpenJ9' : /Server VM/.test(vmLine) ? 'HotSpot Server VM' : vmLine.replace(/ \(build.*$/, ''), openj9 };
}

/** 주 버전: 1.8.0_514 → 8, 21.0.13.1 → 21 */
export const feature = (v: string) => (/^1\.(\d+)/.exec(v) ? +/^1\.(\d+)/.exec(v)![1] : +v.split(/[.+-]/)[0]);
