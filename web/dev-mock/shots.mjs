// Visual QA: node dev-mock/shots.mjs <baseUrl> <outDir>. Uses system Chrome with a fake mic.
import { chromium } from 'playwright-core'
const base = process.argv[2], out = process.argv[3]
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', ...(process.env.WAV ? [`--use-file-for-fake-audio-capture=${process.env.WAV}`] : [])] })
const sizes = { desktop: [1360, 900], mobile: [390, 844] }
for (const scheme of ['light', 'dark']) for (const [name, [width, height]] of Object.entries(sizes)) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, permissions: ['microphone'] })
  const page = await ctx.newPage(); const errs = []
  page.on('pageerror', (e) => errs.push(String(e))); page.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
  await page.goto(base); await page.waitForSelector('text=Start call')
  await page.screenshot({ path: `${out}/${name}-${scheme}-idle.png` })
  await page.getByRole('button', { name: /Start call/ }).click()
  await page.waitForSelector('text=TCK-1042', { timeout: 20000 }).catch(() => {})
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${out}/${name}-${scheme}-call.png`, fullPage: name === 'mobile' })
  await page.getByRole('button', { name: /End call/ }).click().catch(() => {})
  await page.waitForSelector('text=Call summary', { timeout: 15000 }).catch(() => errs.push('no summary'))
  await page.waitForTimeout(600)
  await page.screenshot({ path: `${out}/${name}-${scheme}-summary.png`, fullPage: name === 'mobile' })
  if (scheme === 'light' || name === 'desktop') for (const [tab, f] of [['Agent', 'agent'], ['Knowledge', 'kb'], ['Tickets & orders', 'tickets'], ['Call history', 'history']]) {
    await page.getByRole('tab', { name: tab }).click(); await page.waitForTimeout(700)
    if (f === 'history') { await page.getByRole('button', { name: 'Open' }).first().click().catch(() => {}); await page.waitForTimeout(700) }
    await page.screenshot({ path: `${out}/${name}-${scheme}-${f}.png`, fullPage: name === 'mobile' })
  }
  console.log(name, scheme, 'errors:', errs.length ? errs : 'none')
  await ctx.close()
}
await browser.close()
