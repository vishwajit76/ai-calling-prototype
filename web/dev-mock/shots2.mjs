// UI QA: node dev-mock/shots2.mjs <baseUrl> <outDir>. System Chrome, fake mic, mock backend.
// Covers first run, demo scenario, real-call state machine, error states, Agent/Knowledge/Tickets/History, 390px overflow.
import { chromium } from 'playwright-core'
const base = process.argv[2], out = process.argv[3]
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] })
const sizes = { desktop: [1360, 900], mobile: [390, 844] }
const report = []
const status = (page) => page.locator('[aria-live="polite"][aria-atomic="true"]').first().textContent()
async function ctxFor(scheme, w, h, init) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, permissions: ['microphone'] })
  if (init) await ctx.addInitScript(init)
  const page = await ctx.newPage(); const errs = []
  page.on('pageerror', (e) => errs.push(String(e))); page.on('console', (m) => m.type() === 'error' && errs.push(m.text()))
  return { ctx, page, errs }
}
const shot = (page, name, full) => page.screenshot({ path: `${out}/${name}.png`, fullPage: !!full })

for (const scheme of ['light', 'dark']) for (const [size, [w, h]] of Object.entries(sizes)) {
  const tag = `${size}-${scheme}`, mob = size === 'mobile'
  const { ctx, page, errs } = await ctxFor(scheme, w, h)
  await page.goto(base); await page.waitForSelector('text=Start call')
  await shot(page, `${tag}-01-first-run`)
  // demo scenario
  await page.getByRole('button', { name: 'Watch the example' }).click()
  await page.waitForTimeout(9000); await shot(page, `${tag}-02-demo-mid`, mob)
  const startDisabled = await page.getByRole('button', { name: 'Start call' }).isDisabled()
  await page.getByRole('button', { name: 'Skip to end' }).click(); await page.waitForTimeout(400)
  await shot(page, `${tag}-03-demo-done`, mob)
  report.push(`${tag}: start disabled during demo=${startDisabled}, DEMO-0001 shown=${await page.getByText('DEMO-0001').first().isVisible()}`)
  await page.getByRole('button', { name: 'Close demo scenario' }).click()
  // real call against the mock: record every state label
  const seen = []
  const poll = setInterval(async () => { try { const s = (await status(page))?.replace('Call status: ', ''); if (s && seen[seen.length - 1] !== s) seen.push(s) } catch {} }, 60)
  await page.getByRole('button', { name: 'Start call' }).click()
  await page.waitForSelector('text=TCK-1042', { timeout: 20000 }).catch(() => errs.push('no ticket'))
  await page.waitForTimeout(300); await shot(page, `${tag}-04-call-live`, mob)
  await page.getByRole('button', { name: 'End call' }).click()
  await page.waitForSelector('.ev-summary', { timeout: 15000 }).catch(() => errs.push('no summary'))
  await page.waitForTimeout(800); clearInterval(poll)
  await shot(page, `${tag}-05-call-ended`, mob)
  report.push(`${tag}: states ${seen.join(' > ')}`)
  // tabs
  const overflow = {}
  for (const [tab, f] of [['Agent', 'agent'], ['Knowledge', 'kb'], ['Tickets & orders', 'tickets'], ['Call history', 'history'], ['Live call', 'live']]) {
    await page.getByRole('tab', { name: tab }).click(); await page.waitForTimeout(500)
    overflow[f] = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    if (f === 'live') continue
    await shot(page, `${tag}-10-${f}`, mob)
  }
  report.push(`${tag}: scrollWidth-innerWidth ${JSON.stringify(overflow)}`)
  if (scheme === 'light' || !mob) {
    // Agent dirty / preview / save
    await page.getByRole('tab', { name: 'Agent' }).click()
    const save = page.getByRole('button', { name: 'Save agent' })
    const before = await save.isDisabled()
    await page.getByLabel('Agent name').fill('Aarohi Two'); await page.getByRole('button', { name: 'Preview greeting' }).click()
    await page.waitForTimeout(200); await shot(page, `${tag}-11-agent-dirty`, mob)
    await page.getByLabel('Agent name').fill(''); await page.waitForTimeout(300); await shot(page, `${tag}-12-agent-invalid`, mob)
    await page.getByLabel('Agent name').fill('Aarohi Two'); await save.click(); await page.waitForTimeout(800)
    await shot(page, `${tag}-13-agent-saved`, mob)
    await page.getByRole('button', { name: 'Reset demo data…' }).click(); await page.waitForTimeout(400); await shot(page, `${tag}-14-reset-confirm`)
    await page.getByRole('button', { name: 'Cancel' }).click()
    report.push(`${tag}: save disabled before edit=${before}, after save disabled=${await save.isDisabled()}`)
    // Knowledge import + drawer
    await page.getByRole('tab', { name: 'Knowledge' }).click(); await page.waitForTimeout(400)
    await page.getByRole('button', { name: 'Import' }).click()
    await page.getByLabel('Entries to import').fill('Do you ship abroad? | Not yet — India only.\n"Can I change my address?","Yes, before it ships."\nbroken line\nQ | ' + 'x'.repeat(2100))
    await page.waitForTimeout(200); await shot(page, `${tag}-15-kb-import-preview`)
    await page.getByRole('button', { name: /^Import 2 entries/ }).click(); await page.waitForSelector('text=Imported 2 of 2'); await page.waitForTimeout(700); await shot(page, `${tag}-16-kb-import-done`)
    await page.getByRole('button', { name: 'Done' }).click()
    await page.locator(':is(.ant-table-row, .rowcard):visible', { hasText: 'Do you ship abroad?' }).first().click(); await page.waitForTimeout(400); await shot(page, `${tag}-17-kb-drawer`)
    await page.keyboard.press('Escape'); await page.waitForTimeout(300)
    // tickets + history drawers
    await page.getByRole('tab', { name: 'Tickets & orders' }).click(); await page.waitForTimeout(500)
    await page.locator(':is(.ant-table-row, .rowcard):visible', { hasText: 'TCK-1042' }).first().click(); await page.waitForTimeout(400); await shot(page, `${tag}-18-ticket-drawer`)
    await page.keyboard.press('Escape'); await page.waitForTimeout(300)
    await page.locator(':is(.ant-table-row, .rowcard):visible', { hasText: 'Rohan' }).first().click(); await page.waitForTimeout(400); await shot(page, `${tag}-19-order-drawer`)
    await page.keyboard.press('Escape'); await page.waitForTimeout(300)
    await page.getByRole('tab', { name: 'Call history' }).click(); await page.waitForTimeout(500)
    await page.locator(':is(.ant-table-row, .rowcard):visible').first().click({ timeout: 8000 }).catch(() => errs.push('history row not found')); await page.waitForTimeout(700); await shot(page, `${tag}-20-history-drawer`)
  }
  console.log(report.slice(-5).join('\n'))
  report.push(`${tag}: console errors ${errs.length ? JSON.stringify(errs) : 'none'}`)
  await ctx.close()
}

// error states (desktop light + mobile dark)
for (const [tag, scheme, w, h] of [['desktop-light', 'light', 1360, 900], ['mobile-dark', 'dark', 390, 844]]) {
  let c = await ctxFor(scheme, w, h, () => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError')) })
  await c.page.goto(base); await c.page.waitForSelector('text=Start call'); await c.page.getByRole('button', { name: 'Start call' }).click()
  await c.page.waitForSelector('text=Call failed'); await shot(c.page, `${tag}-30-mic-denied`); await c.ctx.close()
  c = await ctxFor(scheme, w, h); await c.page.routeWebSocket(/\/ws\/call/, (ws) => ws.close())
  await c.page.goto(base); await c.page.waitForSelector('text=Start call'); await c.page.getByRole('button', { name: 'Start call' }).click()
  await c.page.waitForSelector('text=Call failed'); await shot(c.page, `${tag}-31-conn-refused`); await c.ctx.close()
  c = await ctxFor(scheme, w, h); await c.page.routeWebSocket(/\/ws\/call/, (ws) => { ws.send(JSON.stringify({ type: 'status', state: 'error', message: 'Hourly call limit reached for your network.' })); ws.send(JSON.stringify({ type: 'ended', reason: 'error' })); ws.close() })
  await c.page.goto(base); await c.page.waitForSelector('text=Start call'); await c.page.getByRole('button', { name: 'Start call' }).click()
  await c.page.waitForSelector('text=Call failed'); await shot(c.page, `${tag}-32-rate-limit`); await c.ctx.close()
}
await browser.close()
console.log(report.join('\n'))
