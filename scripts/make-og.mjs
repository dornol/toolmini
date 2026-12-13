// static/og.png (링크 공유 미리보기, 1200×630) 를 다시 만든다. playwright-core 필요:
//   node scripts/make-og.mjs   (playwright-core 가 설치돼 있지 않으면 PLAYWRIGHT_CORE=<…/playwright-core/index.mjs>)
import fs from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE ?? 'playwright-core');

const root = new URL('../', import.meta.url).pathname;
const logo = fs.readFileSync(root + 'static/favicon.svg', 'utf8').replace('<svg ', '<svg width="132" height="132" ');
const chips = ['JSON · jq', 'JWT', 'X.509 인증서', 'cron', 'curl -v 분석', 'Access log', 'Spring 시작 로그', 'k8s 파드 장애', '이미지 편집', 'PDF', 'QR', 'Diff'];
const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;width:1200px;height:630px;font-family:'Apple SD Gothic Neo','Pretendard','Noto Sans KR',sans-serif;background:#f6f5ff;color:#1f1b3a;display:flex;flex-direction:column;justify-content:center;padding:0 90px;box-sizing:border-box}
.top{display:flex;align-items:center;gap:36px}
h1{font-size:104px;margin:0;letter-spacing:-3px;font-weight:800}
p{font-size:40px;margin:34px 0 44px;color:#4b4670;font-weight:600}
.chips{display:flex;flex-wrap:wrap;gap:14px;max-width:1000px}
.chips span{font-size:26px;padding:10px 22px;border-radius:999px;background:#fff;border:2px solid #dcd7ff;color:#422ad5;font-weight:600}
</style><div class="top">${logo}<h1>toolmini</h1></div><p>서버 없이, 브라우저 안에서만 동작하는 개발자 도구</p><div class="chips">${chips.map((c) => `<span>${c}</span>`).join('')}</div>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html);
await page.screenshot({ path: root + 'static/og.png' });
await browser.close();
console.log('static/og.png');
