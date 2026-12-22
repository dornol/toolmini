// /version 기준 자료: 버전 목록과 범위 (make.sh 가 node-semver·maven-artifact·Gradle 로 돌린 결과를 ref-*.json 에 적는다)
// node_modules/.bin/jiti gen.mjs > cases.json
import * as V from "../../../src/lib/verrange.ts";

export const NPM_VERSIONS = ["0.0.1", "0.0.2", "0.1.0", "0.1.5", "0.2.0", "1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0", "1.0.1", "1.2.3-0", "1.2.3", "1.2.4", "1.3.0", "1.9.9", "1.10.0", "2.0.0-rc.1", "2.0.0", "2.1.0", "3.0.0", "10.0.0", "v1.5.0", "1.2.3+build.5", "1.2.3-x.7.z.92"];
export const NPM_RANGES = ["^1.2.3", "~1.2.3", "^0.1.5", "^0.0.1", "~1", "1.x", "1.2.x", "*", "", ">=1.0.0 <2.0.0", "1.0.0 - 1.3.0", "1.2 - 2", ">1.2", "<=1.2", ">1", "<2", "^1.2.3-0", "^1.0.0-beta", "~1.0.0-alpha.1", "1.2.3 || >=2.1.0", "^0.0.x", "^1.x", "~>1.2", ">= 1.2.3", "=1.2.3", "1.2.3-x.7.z.92", "<0.0.0", ">=1.0.0-rc.1 <1.0.1", "2.x || 3.x || ^10"];
export const NPM_BAD_RANGES = [">>1.0.0", "^1.2.3.4", "1.2.3 -", "foo"];

export const MAVEN_VERSIONS = ["1", "1.0", "1.0.0", "1-0", "1.0-alpha-1", "1.0-alpha1", "1.0-a1", "1.0-beta-2", "1.0-b2", "1.0-milestone-1", "1.0-M1", "1.0-RC1", "1.0-rc-1", "1.0-CR1", "1.0-SNAPSHOT", "1.0-ga", "1.0-final", "1.0-release", "1.0-sp1", "1.0-sp-1", "1.0.1", "1.0-1", "1.0-xyz", "1.0-abc", "1.0.jre", "2.0.0.Final", "2.0.0", "2.0.0-jre", "33.0.0-jre", "33.0.0-android", "1.2.3.RELEASE", "5.3.30", "6.0.0-M5", "6.0.0", "10.0", "2", "1.1", "1.10", "1.9", "1.0.0.0.1", "3.0-beta", "3.0-beta-5", "3.0.0.beta", "3.0.x1", "3.0-x2", "1.0.0.x1", "1.0.0-x2", "1-1.foo-bar1baz-.1", "1.0-RC-1.1", "1.0-0.0.1", "01.002", "1.0-99999999999999999999"];
export const MAVEN_RANGES = ["[1.0,2.0)", "[1.0,2.0]", "(1.0,2.0)", "[1.0,)", "(,1.0]", "(,1.0],[1.2,)", "[1.0]", "1.0", "[6.0.0-M5,6.0.0]", "[1.0-SNAPSHOT,1.0]", "[33,34)", "(1.0,1.0.1)"];
export const MAVEN_BAD_RANGES = ["[1.0,2.0", "(1.0)", "[2.0,1.0]", "[1.0,2.0),1.5", "[1.0,1.5],[1.2,2.0]"];

export const GRADLE_VERSIONS = ["1.0", "1.0.0", "1.0-dev", "1.0-ALPHA", "1.0-alpha", "1.0-beta", "1.0-zeta", "1.0-rc", "1.0-RC-1", "1.0.rc.1", "1.0-SNAPSHOT", "1.0-final", "1.0-ga", "1.0-release", "1.0-sp", "1.a", "1.1", "1.1.0", "1.1.a", "1.2", "1.10", "1.A", "1.B", "1.b", "1a1", "1.a.1", "2.0", "2.0-rc1", "2.0.0", "10.0", "1.0_1", "1+1", "2.0-dev", "1.1-rc", "1.1.rc", "1.1-RC", "2.0.1"];
export const GRADLE_SELECTORS = ["1.+", "1.0.+", "+", "1.1+", "[1.0,2.0)", "[1.0,2.0]", "]1.0,2.0]", "[1.0,2.0[", "(,1.1]", "[1.1,)", "],1.1]", "[1.1,[", "1.0", "[1.0-rc,1.0]"];

export function cases() {
  const run = (scheme, range, versions) => {
    try {
      const r = V.evaluate(scheme, range, versions);
      return { range, matched: r.matched, best: r.best ?? null, normalized: r.normalized ?? null };
    } catch (e) {
      return { range, error: true };
    }
  };
  return {
    npm: { sorted: V.evaluate("npm", "*", NPM_VERSIONS, true).sorted, ranges: [...NPM_RANGES, ...NPM_BAD_RANGES].map((r) => run("npm", r, NPM_VERSIONS)) },
    maven: {
      sorted: [...MAVEN_VERSIONS].sort(V.compareMaven),
      canonical: Object.fromEntries(MAVEN_VERSIONS.map((v) => [v, V.mavenCanonical(v)])),
      ranges: [...MAVEN_RANGES, ...MAVEN_BAD_RANGES].map((r) => run("maven", r, MAVEN_VERSIONS)),
    },
    gradle: { sorted: [...GRADLE_VERSIONS].sort(V.compareGradle), ranges: GRADLE_SELECTORS.map((r) => run("gradle", r, GRADLE_VERSIONS)) },
  };
}

if (process.argv[1]?.endsWith("gen.mjs")) process.stdout.write(JSON.stringify(cases(), null, 1) + "\n");
