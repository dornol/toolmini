// class 파일 버전(major) ↔ Java 버전. JAR 검사와 Spring Boot 시작 로그 분석이 같이 쓴다.

/** major → 'Java 17' 같은 이름. 45~52 는 옛 이름(1.1~8) */
export function javaOfMajor(major: number): string {
	if (major >= 53) return `Java ${major - 44}`;
	const old: Record<number, string> = { 45: 'Java 1.1', 46: 'Java 1.2', 47: 'Java 1.3', 48: 'Java 1.4', 49: 'Java 5', 50: 'Java 6', 51: 'Java 7', 52: 'Java 8' };
	return old[major] ?? `알 수 없음 (major ${major})`;
}

/** major → 숫자 Java 버전 (8, 11, 17 …). 52 미만은 1.x 의 x */
export const featureOfMajor = (major: number): number => (major >= 53 ? major - 44 : major - 44);

/** Java 버전 → major (8 → 52, 17 → 61) */
export const majorOfFeature = (java: number): number => java + 44;

/** '61.0' 이나 61 → 61 */
export const parseMajor = (s: string | number): number => (typeof s === 'number' ? s : parseInt(s, 10));

/** LTS 여부 (8, 11, 17, 21, 25 …: 17 부터 2년마다) */
export const isLts = (java: number): boolean => java === 8 || java === 11 || (java >= 17 && (java - 17) % 4 === 0);

/** Spring Boot 버전이 요구하는 최소 Java */
export function minJavaForBoot(boot: string): number | undefined {
	const m = /^(\d+)\.(\d+)/.exec(boot);
	if (!m) return;
	const major = +m[1];
	if (major >= 3) return 17;
	if (major === 2) return 8;
	if (major === 1) return 6;
}
