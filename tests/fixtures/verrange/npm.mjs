// node-semver 로: 정렬(프리릴리스 포함), 범위마다 validRange·맞는 버전·maxSatisfying, 틀린 범위는 error
import fs from "node:fs";
import semver from "semver";
const c = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const versions = c.versions;
const valid = versions.filter((v) => semver.valid(v));
const out = {
  version: JSON.parse(fs.readFileSync("/w/node_modules/semver/package.json", "utf8")).version,
  sorted: [...valid].sort(semver.compare),
  ranges: c.ranges.map((range) => {
    const norm = semver.validRange(range);
    if (norm === null) return { range, error: true };
    const matched = semver.sort(valid.filter((v) => semver.satisfies(v, range)));
    return { range, normalized: norm, matched, best: semver.maxSatisfying(valid, range) };
  }),
};
process.stdout.write(JSON.stringify(out, null, 1) + "\n");
