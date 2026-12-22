// 취약점 검사(/vuln)의 바깥 API 를 흉내 낸다: 합성 자료(CVE-2099-…)만 쓴다. 단위 시험(fetch 로)과 브라우저 시험(page.route 로)이 함께 쓴다.
// OSV 처럼 패키지에 걸린 취약점을 버전과 상관없이 모두 돌려주고(버전 판정은 화면 쪽이 한다), 한 쪽에 2개씩 나눠 next_page_token 으로 넘긴다
export const NOW = Date.parse("2026-12-21T03:00:00Z");

const tomcatMaven = (ranges) =>
  ["org.apache.tomcat.embed:tomcat-embed-core", "org.apache.tomcat:tomcat-catalina"].flatMap((name) =>
    ranges.map((events) => ({ package: { ecosystem: "Maven", name }, ranges: [{ type: "ECOSYSTEM", events }] })),
  );

export const VULNS = [
  {
    id: "GHSA-0001-aaaa-0001",
    aliases: ["CVE-2099-1001", "BIT-tomcat-2099-1001"],
    summary: "Synthetic: remote code execution through partial PUT",
    published: "2099-01-01T00:00:00Z",
    severity: [{ type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H" }],
    database_specific: { severity: "CRITICAL" },
    affected: tomcatMaven([
      [{ introduced: "9.0.0.M1" }, { fixed: "9.0.99" }],
      [{ introduced: "10.1.0-M1" }, { fixed: "10.1.35" }],
    ]),
  },
  {
    id: "BIT-tomcat-2099-1001",
    aliases: ["CVE-2099-1001", "GHSA-0001-aaaa-0001"],
    details: "Synthetic Bitnami copy of the same issue\nsecond line",
    published: "2098-12-30T00:00:00Z",
    database_specific: { severity: "Critical" },
    affected: [{ package: { ecosystem: "Bitnami", name: "tomcat" }, ranges: [{ type: "SEMVER", events: [{ introduced: "9.0.0" }, { fixed: "9.0.99" }, { introduced: "10.1.0" }, { fixed: "10.1.35" }] }] }],
  },
  {
    id: "BIT-tomcat-2099-1002",
    aliases: ["CVE-2099-1002"],
    summary: "Synthetic: denial of service in HTTP/2",
    published: "2099-02-01T00:00:00Z",
    database_specific: { severity: "Medium" },
    affected: [{ package: { ecosystem: "Bitnami", name: "tomcat" }, ranges: [{ type: "SEMVER", events: [{ introduced: "9.0.70" }, { fixed: "9.0.107-2-0" }] }] }],
  },
  {
    id: "GHSA-0003-aaaa-0003",
    aliases: ["CVE-2099-1003"],
    summary: "Synthetic: fixed only in the next major line",
    published: "2099-03-01T00:00:00Z",
    database_specific: { severity: "MODERATE" },
    affected: tomcatMaven([[{ introduced: "0" }, { fixed: "11.0.2" }]]),
  },
  {
    id: "GHSA-0004-aaaa-0004",
    aliases: ["CVE-2099-1004"],
    summary: "Synthetic: no fixed version yet",
    published: "2099-04-01T00:00:00Z",
    // 등급 이름이 없으면 CVSS 3 벡터로 (2.6 → 낮음)
    severity: [{ type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:H/PR:L/UI:R/S:U/C:L/I:N/A:N" }],
    affected: tomcatMaven([[{ introduced: "9.0.0.M1" }, { last_affected: "9.0.85" }]]),
  },
  {
    id: "GHSA-0005-aaaa-0005",
    aliases: ["CVE-2099-1005"],
    summary: "Synthetic: withdrawn advisory",
    withdrawn: "2099-05-02T00:00:00Z",
    database_specific: { severity: "HIGH" },
    affected: tomcatMaven([[{ introduced: "0" }]]),
  },
  {
    id: "GHSA-0006-aaaa-0006",
    aliases: ["CVE-2099-2001"],
    summary: "Synthetic: prototype pollution",
    published: "2099-06-01T00:00:00Z",
    database_specific: { severity: "HIGH" },
    affected: [{ package: { ecosystem: "npm", name: "lodash" }, ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "4.17.21" }] }] }],
  },
  // 운영체제 패키지: CVE 번호는 upstream 에, 등급은 CVSS·Ubuntu 우선순위·Red Hat 계열 제목·Debian 긴급도로
  {
    id: "DEBIAN-CVE-2099-3001",
    upstream: ["CVE-2099-3001"],
    details: "Synthetic OpenSSL key length issue.\nMore.",
    published: "2099-02-01T00:00:00Z",
    severity: [{ type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H" }],
    affected: [{ package: { ecosystem: "Debian:12", name: "openssl" }, ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }, { fixed: "3.0.11-1~deb12u2" }] }], ecosystem_specific: { urgency: "high" } }],
  },
  {
    id: "DEBIAN-CVE-2099-3002",
    upstream: ["CVE-2099-3002"],
    details: "Synthetic OpenSSL issue nobody plans to fix.",
    affected: [{ package: { ecosystem: "Debian:12", name: "openssl" }, ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }] }], ecosystem_specific: { urgency: "unimportant" } }],
  },
  {
    // 위 두 CVE 를 묶은 공지: CVE 마다 기록이 따로 있으므로 겹쳐서 빠진다
    id: "DSA-9999-1",
    upstream: ["CVE-2099-3001", "CVE-2099-3002"],
    summary: "openssl - security update",
    affected: [{ package: { ecosystem: "Debian:12", name: "openssl" }, ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }, { fixed: "3.0.11-1~deb12u2" }] }] }],
  },
  {
    id: "UBUNTU-CVE-2099-3004",
    upstream: ["CVE-2099-3004"],
    details: "Synthetic Ubuntu-rated issue.",
    severity: [{ type: "Ubuntu", score: "medium" }],
    affected: [{ package: { ecosystem: "Ubuntu:22.04:LTS", name: "openssl" }, ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }, { fixed: "3.0.2-0ubuntu1.12" }] }] }],
  },
  {
    // 공지 하나가 CVE 두 개: 그중 하나(CVE-2099-1001)가 실제 공격 중
    id: "RLSA-2099:0001",
    upstream: ["CVE-2099-1001", "CVE-2099-3003"],
    summary: "Important: openssl security update",
    affected: ["openssl", "openssl-libs"].map((name) => ({ package: { ecosystem: "Rocky Linux:9", name }, ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }, { fixed: "1:3.0.7-28.el9_4" }] }] })),
  },
];

// CVE 원본 기록: 패키지 없이(GIT 범위뿐) 설명·CVSS·별칭·배포판 공지만 (OSV 의 CVE-… 기록과 같은 꼴)
export const CVE_RECORDS = [
  {
    id: "CVE-2099-1001",
    aliases: ["GHSA-0001-aaaa-0001", "BIT-tomcat-2099-1001"],
    related: ["SUSE-SU-2099:0001-1", "ALSA-2099:0002"],
    details: "Synthetic Tomcat partial PUT issue.\n\nSecond paragraph with more detail.",
    published: "2099-01-01T00:00:00Z",
    severity: [{ type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H" }],
    affected: [{ ranges: [{ type: "GIT", repo: "https://example.com/tomcat.git", events: [{ introduced: "0" }] }] }],
    references: [{ type: "ADVISORY", url: "https://example.com/security/2099-1001" }],
  },
];

export const KEV = {
  title: "synthetic",
  count: 1,
  catalogVersion: "2026.12.20",
  dateReleased: "2026-12-20T15:00:00.000Z",
  vulnerabilities: [
    {
      cveID: "CVE-2099-1001",
      vendorProject: "Apache",
      product: "Tomcat",
      vulnerabilityName: "Synthetic Apache Tomcat Partial PUT Vulnerability",
      dateAdded: "2099-01-05",
      shortDescription: "Synthetic description of a partial PUT issue.",
      requiredAction: "Apply mitigations per vendor instructions.",
      dueDate: "2099-01-26",
      knownRansomwareCampaignUse: "Known",
      notes: "",
      cwes: ["CWE-502"],
    },
    {
      cveID: "CVE-2099-4001",
      vendorProject: "Example Networks",
      product: "Edge Gateway",
      vulnerabilityName: "Synthetic Example Edge Gateway Authentication Bypass",
      dateAdded: "2026-12-18",
      shortDescription: "Synthetic authentication bypass.",
      requiredAction: "Apply updates.",
      dueDate: "2027-01-08",
      knownRansomwareCampaignUse: "Unknown",
      notes: "",
      cwes: ["CWE-287"],
    },
    {
      cveID: "CVE-2099-4002",
      vendorProject: "Fortinet",
      product: "FortiOS",
      vulnerabilityName: "Synthetic Fortinet FortiOS Heap Overflow",
      dateAdded: "2026-11-10",
      shortDescription: "Synthetic heap overflow.",
      requiredAction: "Apply updates.",
      dueDate: "2026-12-01",
      knownRansomwareCampaignUse: "Known",
      notes: "",
      cwes: [],
    },
    {
      cveID: "CVE-2099-4003",
      vendorProject: "Old Vendor",
      product: "Legacy Portal",
      vulnerabilityName: "Synthetic Old Portal Injection",
      dateAdded: "2025-03-01",
      // 내려받은 CSV 를 엑셀·LibreOffice 가 열 때: 수식으로 읽히면 안 되고, 따옴표·쉼표·줄바꿈이 칸을 깨면 안 된다
      shortDescription: 'Synthetic injection, see "notes".\nSecond line.',
      requiredAction: '=HYPERLINK("http://example.invalid","Discontinue use")',
      dueDate: "2025-03-22",
      knownRansomwareCampaignUse: "Unknown",
      notes: "",
      cwes: [],
    },
  ],
};
export const EPSS = { "CVE-2099-1001": [0.97, 0.999], "CVE-2099-1002": [0.0123, 0.5], "CVE-2099-2001": [0.2, 0.9] };
export const EOL = {
  debian: {
    result: {
      links: { html: "https://endoflife.date/debian" },
      releases: [
        { name: "13", label: "13 (Trixie)", isEol: false, isMaintained: true, eolFrom: "2028-08-09", latest: { name: "13.3" } },
        { name: "12", label: "12 (Bookworm)", isEol: false, isMaintained: true, eolFrom: "2026-06-10", latest: { name: "12.15" } },
      ],
    },
  },
  tomcat: {
    result: {
      links: { html: "https://endoflife.date/tomcat" },
      releases: [
        { name: "11.0", isEol: false, isMaintained: true, eolFrom: null, latest: { name: "11.0.30" } },
        { name: "10.1", isEol: false, isMaintained: true, eolFrom: null, latest: { name: "10.1.63" } },
        { name: "9.0", isEol: false, isMaintained: true, eolFrom: "2027-03-31", latest: { name: "9.0.125" } },
        { name: "8.5", isEol: true, isMaintained: false, eolFrom: "2024-03-31", latest: { name: "8.5.100" } },
      ],
    },
  },
};

// 커널처럼 공지가 아주 많은 패키지 (vuln.ts 의 HEAVY 를 넘는 수): 상세는 받지 않고 실제 공격 목록(KEV)에 오른 것만 따로 받아야 한다.
// 고친 버전이 있는 것 250개 + 고친 버전이 없는 것 10개 + KEV 에 오른 CVE-2099-1001 하나
const kernel = (id, fixed) => ({
  id,
  upstream: [id.replace("DEBIAN-", "")],
  details: `Synthetic kernel issue ${id}.`,
  affected: [{ package: { ecosystem: "Debian:12", name: "linux" }, ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }, ...(fixed ? [{ fixed }] : [])] }] }],
});
export const KERNEL = [
  ...Array.from({ length: 250 }, (_, i) => kernel(`DEBIAN-CVE-2098-${String(i + 1).padStart(4, "0")}`, "6.1.90-1")),
  ...Array.from({ length: 10 }, (_, i) => kernel(`DEBIAN-CVE-2098-${String(i + 901).padStart(4, "0")}`)),
  kernel("DEBIAN-CVE-2099-1001", "6.1.99-1"),
];

const PAGE = 2;
const matches = (v, pkg) => v.affected.some((a) => a.package.ecosystem === pkg.ecosystem && a.package.name === pkg.name);
const all = () => [...VULNS, ...KERNEL];
// 한 쪽에 2개씩 (공지가 아주 많으면 100개씩: OSV 는 1000개씩)
function page(list, token) {
  const size = list.length > 50 ? 100 : PAGE;
  const start = token ? +token : 0;
  const next = start + size < list.length ? String(start + size) : undefined;
  return { part: list.slice(start, start + size), next };
}

/** 요청 하나에 응답 하나: { status, body } (body 는 JSON 으로 보낼 값). 모르는 주소는 null. log 에 요청을 적는다 */
export function answer(url, body, log = []) {
  const u = new URL(url);
  log.push(`${u.host}${u.pathname}`);
  if (u.host === "api.osv.dev" && u.pathname === "/v1/querybatch") {
    const results = JSON.parse(body).queries.map((q) => {
      const { part, next } = page(all().filter((v) => matches(v, q.package)), q.page_token);
      return { vulns: part.map((v) => ({ id: v.id, modified: "2099-01-01T00:00:00Z" })), ...(next ? { next_page_token: next } : {}) };
    });
    return { status: 200, body: { results } };
  }
  if (u.host === "api.osv.dev" && u.pathname === "/v1/query") {
    const q = JSON.parse(body);
    const { part, next } = page(all().filter((v) => matches(v, q.package)), q.page_token);
    return { status: 200, body: { vulns: part, ...(next ? { next_page_token: next } : {}) } };
  }
  if (u.host === "api.osv.dev" && u.pathname.startsWith("/v1/vulns/")) {
    const id = decodeURIComponent(u.pathname.slice("/v1/vulns/".length));
    const v = [...CVE_RECORDS, ...all()].find((x) => x.id === id);
    return v ? { status: 200, body: v } : { status: 404, body: { code: 5, message: "Bug not found." } };
  }
  if (u.host === "raw.githubusercontent.com" && u.pathname.endsWith("/known_exploited_vulnerabilities.json")) return { status: 200, body: KEV };
  if (u.host === "api.first.org") {
    const cves = (u.searchParams.get("cve") ?? "").split(",");
    return { status: 200, body: { data: cves.filter((c) => EPSS[c]).map((c) => ({ cve: c, epss: String(EPSS[c][0]), percentile: String(EPSS[c][1]) })) } };
  }
  if (u.host === "endoflife.date") {
    const p = u.pathname.split("/").pop();
    return EOL[p] ? { status: 200, body: EOL[p] } : { status: 404, body: { error: "not found" } };
  }
  return null;
}

/** 단위 시험용 fetch */
export function fakeFetch(log = []) {
  return async (url, init) => {
    const a = answer(String(url), init?.body, log);
    if (!a) throw new TypeError("blocked: " + url);
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
  };
}
