// dmp.ts 시험용 합성 minidump (tests/unit/dmp-build.mjs 로 조립, 값은 모두 지어낸 것)를 <dir>/syn-*.dmp 로 쓴다
import fs from 'node:fs';
import path from 'node:path';
import { buildDump, context } from '../../unit/dmp-build.mjs';

const IMG = 0x7ff6_1000_0000n;
const NT = 0x7ffb_2000_0000n;
const GUID = [0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf0, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88];
const mods = [
	{ base: IMG, size: 0x200000, path: 'C:\\Program Files\\Demo\\demo.exe', version: [2, 4, 1, 7], timestamp: 0x6500_0000, pdb: { guid: GUID, age: 3, file: 'D:\\build\\demo.pdb' } },
	{ base: IMG + 0x1000_0000n, size: 0x80000, path: 'C:\\Program Files\\Demo\\render.dll', version: [2, 4, 0, 0] },
	{ base: NT, size: 0x1f8000, path: 'C:\\Windows\\System32\\ntdll.dll', version: [10, 0, 26100, 1] }
];

export const DUMPS = {
	'syn-x64-av': () =>
		buildDump({
			time: 1765000003,
			sys: { arch: 9, major: 10, minor: 0, build: 26100, productType: 1, cpus: 16 },
			modules: mods,
			unloaded: [{ base: 0x7ffb_6000_0000n, size: 0x10000, path: 'C:\\Windows\\System32\\oldplugin.dll' }],
			threads: [
				{ id: 0x1a10, ctx: context('x64', { ip: NT + 0x100n, sp: 0x50000n }) },
				{ id: 0x2b20, ctx: context('x64', { ip: IMG + 0x1a2b3n, sp: 0x60000n }) }
			],
			threadNames: [[0x2b20, 'worker-io']],
			exception: { threadId: 0x2b20, code: 0xc0000005, address: IMG + 0x1a2b3n, params: [1n, 0x18n], ctx: context('x64', { ip: IMG + 0x1a2b3n, sp: 0x60000n }) },
			misc: { pid: 4242, create: 1765000000, user: 3, kernel: 1 }
		}),
	'syn-x86-cpp': () =>
		buildDump({
			sys: { arch: 0, major: 10, minor: 0, build: 19045, cpus: 4 },
			modules: [{ base: 0x0040_0000n, size: 0x100000, path: 'C:\\app\\legacy.exe', version: [1, 0, 0, 1], timestamp: 0x5f00_1234 }, { base: 0x7700_0000n, size: 0x1a0000, path: 'C:\\Windows\\SysWOW64\\ntdll.dll' }],
			threads: [{ id: 0x10, ctx: context('x86', { ip: 0x0040_2000n, sp: 0x0019_f000n, fp: 0x0019_f100n }) }],
			exception: { threadId: 0x10, code: 0xe06d7363, address: 0x7700_1234n, params: [0x19930520n, 0x0019_f200n, 0x0040_5000n], ctx: context('x86', { ip: 0x7700_1234n, sp: 0x0019_f000n }) },
			misc: { pid: 77 }
		}),
	'syn-x64-stackoverflow': () =>
		buildDump({
			sys: { arch: 9, major: 10, minor: 0, build: 22631, cpus: 8 },
			modules: mods,
			threads: [{ id: 0x99, ctx: context('x64', { ip: IMG + 0x3000n, sp: 0x1000n }) }],
			exception: { threadId: 0x99, code: 0xc00000fd, address: IMG + 0x3000n, params: [1n, 0xff8n], ctx: context('x64', { ip: IMG + 0x3000n, sp: 0x1000n }) }
		})
};

export function writeGen(dir) {
	fs.mkdirSync(dir, { recursive: true });
	for (const [n, f] of Object.entries(DUMPS)) fs.writeFileSync(path.join(dir, `${n}.dmp`), f());
}
