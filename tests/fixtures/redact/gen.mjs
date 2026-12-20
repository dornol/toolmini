// redact.ts 시험 자료: 고정 시드로 가짜 비밀(형식만 진짜와 같은 무작위 값)을 섞은 로그·설정 파일을 만들고, 기본 설정으로 가린 결과를 함께 쓴다.
// 비밀처럼 생긴 글을 저장소에 두지 않으려고 파일은 시험할 때마다 만든다 (저장하는 것은 탐지기가 찾은 위치뿐)
// <dir>/orig/<파일>, <dir>/masked/<파일>
import fs from 'node:fs';
import path from 'node:path';
import { redact, defaultKinds } from '../../../src/lib/redact.ts';

function rng(seed) {
	let s = seed >>> 0;
	return () => ((s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0) / 2 ** 32);
}
const r = rng(20261220);
const pick = (chars, n) => Array.from({ length: n }, () => chars[Math.floor(r() * chars.length)]).join('');
const AN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const UP = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const HEX = '0123456789abcdef';
const B64 = AN + '+/';
const URL64 = AN + '-_';
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

function luhnFix(d) {
	for (let c = 0; c < 10; c++) {
		const s = d + c;
		let sum = 0;
		for (let i = 0; i < s.length; i++) {
			let x = +s[s.length - 1 - i];
			if (i % 2) x = x * 2 > 9 ? x * 2 - 9 : x * 2;
			sum += x;
		}
		if (sum % 10 === 0) return s;
	}
}

/** 우리가 가리려는 것: 종류 → 값 */
export function secrets() {
	return {
		aws: 'AKIA' + pick(UP.replace(/[01]/g, ''), 16),
		awsSecret: pick(AN + '/+', 40),
		ghp: 'ghp_' + pick(AN, 36),
		ghpat: 'github_pat_' + pick(AN, 22) + '_' + pick(AN, 59),
		glpat: 'glpat-' + pick(URL64, 20),
		slack: 'xoxb-' + pick('0123456789', 12) + '-' + pick('0123456789', 13) + '-' + pick(AN, 24),
		google: 'AIza' + pick(URL64, 35),
		// 끝이 - 인 키 (예전엔 \b 때문에 끝 글자가 남았다)
		openai: 'sk-proj-' + pick(URL64, 48) + 'T3BlbkFJ' + pick(URL64, 47) + '-',
		anthropic: 'sk-ant-api03-' + pick(URL64, 93) + 'AA',
		stripe: 'sk_' + 'live_' + pick(AN, 24),
		sendgrid: 'SG.' + pick(URL64, 22) + '.' + pick(URL64, 43),
		npm: 'npm_' + pick(AN, 36),
		// 우리가 형식으로는 모르는 것 (값 이름으로 잡히는지 보려고)
		hf: 'hf_' + pick(AN.replace(/\d/g, ''), 34),
		twilio: 'SK' + pick(HEX, 32),
		digitalocean: 'dop_v1_' + pick(HEX, 64),
		shopify: 'shpat_' + pick(HEX, 32),
		jwt: `eyJ${b64u({ alg: 'HS256', typ: 'JWT' }).slice(3)}.${b64u({ sub: 'u' + pick('0123456789', 6), exp: 1893456000 })}.${pick(URL64, 43)}`,
		bearer: pick(URL64, 40),
		dbpass: pick(AN, 18) + '!',
		urlpass: pick(AN, 14),
		session: pick(HEX, 32),
		privkeyBody: Array.from({ length: 12 }, () => pick(B64, 64)).join('\n'),
		card: luhnFix('4' + pick('123456789', 14)),
		ip: `${10 + Math.floor(r() * 100)}.${Math.floor(r() * 250)}.${Math.floor(r() * 250)}.${1 + Math.floor(r() * 250)}`,
		ipv6: `2406:da12:${pick(HEX, 4)}:${pick(HEX, 4)}::${pick(HEX, 3)}`
	};
}

export function files() {
	const s = secrets();
	return {
		'application.yml': `spring:
  datasource:
    url: jdbc:postgresql://${s.ip}:5432/app
    username: app
    password: ${s.dbpass}
  security:
    oauth2:
      client:
        registration:
          github:
            client-id: Iv1.${pick(HEX, 16)}
            client-secret: ${pick(HEX, 40)}
cloud:
  aws:
    credentials:
      access-key: ${s.aws}
      secret-key: ${s.awsSecret}
`,
		'.env': `GITHUB_TOKEN=${s.ghp}
GITLAB_TOKEN=${s.glpat}
SLACK_BOT_TOKEN=${s.slack}
GOOGLE_API_KEY=${s.google}
OPENAI_API_KEY=${s.openai}
ANTHROPIC_API_KEY=${s.anthropic}
STRIPE_SECRET_KEY=${s.stripe}
SENDGRID_API_KEY=${s.sendgrid}
NPM_TOKEN=${s.npm}
HF_TOKEN=${s.hf}
TWILIO_API_KEY=${s.twilio}
DIGITALOCEAN_TOKEN=${s.digitalocean}
SHOPIFY_ACCESS_TOKEN=${s.shopify}
GH_PAT=${s.ghpat}
`,
		'curl.txt': `> GET /api/v1/orders HTTP/1.1
> Host: api.internal-shop.co.kr
> Authorization: Bearer ${s.bearer}
> Cookie: SESSION=${s.session}; theme=dark
>
< HTTP/1.1 200 OK
< Set-Cookie: SESSION=${s.session}; Path=/; HttpOnly
`,
		'app.log': `2026-12-20 10:00:01 INFO  connecting to https://admin:${s.urlpass}@db.internal-shop.co.kr:5432/app
2026-12-20 10:00:02 DEBUG token=${s.jwt}
2026-12-20 10:00:03 INFO  payment card=${s.card.replace(/(\d{4})(?=\d)/g, '$1-')} ok from ${s.ip} / ${s.ipv6}
2026-12-20 10:00:04 WARN  user 김철수 010-0123-4567 kim@shop-internal.co.kr
2026-12-20 10:00:05 DEBUG clients ready: hf ${s.hf}, twilio ${s.twilio}, do ${s.digitalocean}, shopify ${s.shopify}, openai ${s.openai}
`,
		'config.json': JSON.stringify({ apiKey: s.google, clientSecret: pick(HEX, 32), nested: { accessToken: s.ghp, password: s.dbpass } }, null, 2) + '\n',
		'id_rsa': `-----BEGIN RSA PRIVATE KEY-----\n${s.privkeyBody}\n-----END RSA PRIVATE KEY-----\n`
	};
}

/** 카드번호·IPv6 후보: Python(stdnum.luhn·ipaddress) 판정과 우리 판정을 맞춘다. 비밀이 아니라 저장해도 됨 */
export const CARDS = ['4111111111111111', '4111111111111112', '5500000000000004', '378282246310005', '6011111111111117', '3530111333300000', '4222222222222', '79927398713', '1234567812345670', '0000000000000000'];
export const IPV6 = ['2406:da12:1:2::3', 'fe80::1%eth0', '::ffff:192.0.2.1', '2001:db8::1', '1::', '::2', 'fe80:0:0:0:0:0:0:1', '12:34:56', 'a:b:c:d:e:f:1:2', '2406:da12::ab::1', 'gggg::1', '1:2:3:4:5:6:7:8:9'];

export function writeGen(dir) {
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, 'checks.json'), JSON.stringify({ cards: CARDS, ipv6: IPV6 }));
	const o = { kinds: defaultKinds(), style: 'fake', custom: [], keepDomains: [] };
	for (const [name, text] of Object.entries(files())) {
		for (const [sub, t] of [['orig', text], ['masked', redact(text, o).text]]) {
			fs.mkdirSync(path.join(dir, sub), { recursive: true });
			fs.writeFileSync(path.join(dir, sub, name), t);
		}
	}
}
