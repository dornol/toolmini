import { it } from 'vitest';
// mac.ts: 표기·EUI-64·링크 로컬을 Python netaddr 1.3 과, 링크 로컬을 Linux 커널(더미 인터페이스에 MAC 을 준 주소)과, 제조사를 등록부 CSV 를 따로 읽은 Python 과,
// Docker 브리지 MAC 이 무작위 로컬 관리 주소인지 (tests/fixtures/mac/make.sh)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as M from '../../src/lib/mac.ts';
import { MACS, GROUP, INPUTS, VENDOR_MACS } from '../fixtures/mac/cases.mjs';

const FX = 'tests/fixtures/mac/';
const J = (f) => JSON.parse(fs.readFileSync(FX + f, 'utf8'));
const mac = (s) => {
	const r = M.parseMac(s);
	assert.ok(!('error' in r), `${s}: ${r.error}`);
	return r;
};
const fmt = (m, label) => M.formats(m).find((f) => f.label === label).value;

it('표기와 EUI-64·링크 로컬 = netaddr', () => {
	const ref = J('ref-netaddr.json');
	assert.equal(ref.version, '1.3.0');
	for (const s of [...MACS, ...GROUP]) {
		const r = ref.macs[s];
		const m = mac(s);
		assert.equal(fmt(m, '콜론 (소문자)'), r.mac_unix_expanded, s);
		assert.equal(fmt(m, '하이픈 (대문자)'), r.mac_eui48, s);
		assert.equal(fmt(m, '점 4자리 (Cisco)'), r.mac_cisco, s);
		assert.equal(fmt(m, '구분 없음').toUpperCase(), r.mac_bare, s);
		assert.equal(fmt(m, 'PostgreSQL macaddr'), r.mac_pgsql, s);
		const e = M.eui64(m);
		assert.equal(e.linkLocal, r.link_local, s);
		assert.equal(e.eui64.replace(/:/g, '-').toUpperCase(), r.modified_eui64.replace(/^(..)/, (x) => (parseInt(x, 16) ^ 2).toString(16).padStart(2, '0').toUpperCase()), s);
		assert.equal(M.inspect(m).multicast, (r.packed_first & 1) === 1);
	}
});

it('읽기 꼴: netaddr 가 읽는 것은 같게, 0x 접두사만 우리가 더 받음', () => {
	const ref = J('ref-netaddr.json').inputs;
	for (const [raw, want] of INPUTS) {
		const r = M.parseMac(raw);
		if (want === null) assert.ok('error' in r, `${raw} 는 거부`);
		else assert.equal(M.macString(r.bytes), want, raw);
		if (raw !== '0xaabbccddeeff') assert.equal(ref[raw], want, `netaddr ${raw}`);
	}
	assert.equal(ref['0xaabbccddeeff'], null);
	assert.equal(mac('00:11:22:33:44:55:66:77').eui64, true);
	assert.match(M.parseMac('aa:bb:cc').error, /꼴이 아닙니다/);
});

it('링크 로컬 = Linux 커널이 더미 인터페이스에 만든 fe80:: 주소', () => {
	const rows = fs.readFileSync(FX + 'ref-kernel.tsv', 'utf8').trim().split('\n').filter((l) => !l.startsWith('#'));
	assert.equal(rows.length, MACS.length);
	for (const l of rows) {
		const [m, ll] = l.split('\t');
		assert.equal(M.eui64(mac(m)).linkLocal, ll, m);
	}
});

it('제조사: 가장 긴 접두사(MA-S → MA-M → MA-L) = 등록부 CSV 를 따로 읽은 Python', async () => {
	const ref = J('ref-vendor.json');
	const t = await M.loadOui();
	assert.equal(t.count, ref.count);
	assert.equal(t.map.size, ref.count);
	for (const s of VENDOR_MACS) {
		const v = M.lookup(t.map, mac(s).bytes);
		assert.deepEqual(v ? [v.name, v.prefix, v.registry] : null, ref.vendors[s], s);
	}
	// 세 등록부가 다 걸린다
	const regs = new Set(Object.values(ref.vendors).filter(Boolean).map((v) => v[2]));
	assert.deepEqual([...regs].sort(), ['MA-L', 'MA-M', 'MA-S']);
	assert.match(t.date, /^\d{4}-\d\d-\d\d$/);
});

it('Docker 29 브리지 MAC 은 02:42 + IPv4 가 아니라 무작위 로컬 관리 유니캐스트', () => {
	const rows = fs.readFileSync(FX + 'ref-docker.tsv', 'utf8').trim().split('\n');
	const last = rows.pop();
	assert.match(last, /^# default\t172\.17\.0\.\d+ ([0-9a-f:]{17}) \t(\d+)\./);
	const [, dmac, major] = /([0-9a-f:]{17}) \t(\d+)/.exec(last);
	for (const m of [...rows.map((r) => r.split('\t')[1]), dmac]) {
		const i = M.inspect(mac(m));
		assert.equal(i.local, true, m);
		assert.equal(i.multicast, false, m);
		if (+major >= 29) assert.ok(!m.startsWith('02:42'), m);
	}
	assert.ok(M.inspect(mac('02:42:ac:11:00:02')).notes.some((n) => n.includes('172.17.0.2') && n.includes('Docker 29')));
});

it('알려진 범위·로컬 관리 MAC 만들기·글에서 뽑기', () => {
	const n = (s) => M.inspect(mac(s)).notes.join(' / ');
	assert.match(n('01:00:5e:00:00:fb'), /IPv4 멀티캐스트/);
	assert.match(n('33:33:00:00:00:01'), /IPv6 멀티캐스트/);
	assert.match(n('00:00:5e:00:01:0a'), /VRRP IPv4 가상 라우터 10번/);
	assert.match(n('00:00:0c:07:ac:0a'), /HSRP v1 그룹 10/);
	assert.match(n('00:00:0c:9f:f0:2a'), /HSRP v2 그룹 42/);
	assert.match(n('ff:ff:ff:ff:ff:ff'), /브로드캐스트/);
	assert.match(n('ba:9f:4e:01:02:03'), /로컬 관리/);
	assert.equal(M.inspect(mac('ff:ff:ff:ff:ff:ff')).kind, '브로드캐스트');
	for (let i = 0; i < 50; i++) {
		const r = M.randomMac();
		assert.equal(r[0] & 3, 2, '로컬 관리 유니캐스트');
	}
	assert.equal(M.macString(M.randomMac(Uint8Array.from([0x02, 0x00, 0x5e]), () => new Uint8Array(6).fill(0xaa))), '02:00:5e:aa:aa:aa');
	const got = M.extractMacs(M.SAMPLE_ARP).map((x) => M.macString(x.mac.bytes));
	assert.deepEqual(got, ['88:36:6c:aa:bb:01', '3c:22:fb:12:34:56', 'ba:9f:4e:01:02:03', '02:42:ac:11:00:02', '01:00:5e:00:00:fb', '00:00:0c:07:ac:0a']);
	assert.deepEqual(M.extractMacs('ip 192.168.0.1 time 12:34:56 uuid 0011-2233'), []);
});
