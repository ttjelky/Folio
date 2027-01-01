import { expect, test, type Page } from '@playwright/test'

import { emptyDay, start } from './helpers.ts'

const DRAFT = {
  title: 'One line, one run',
  lead: 'A calm day.',
  blocks: [
    { type: 'h2', text: 'Morning code' },
    { type: 'paragraph', text: 'The login bug hid in a single line and by noon it was gone for good' },
  ],
}

/** Answers `url` the way the server does while the AI is writing; `tell` sends the next line. */
async function liveAnswer(page: Page, url: string) {
  await page.addInitScript((part) => {
    const real = window.fetch
    window.fetch = async (input, init) => {
      if (!String(input).includes(part) || !String(init?.body).includes('"live":true')) return real(input, init)
      Object.assign(window, { sent: JSON.parse(String(init!.body)) })
      const body = new ReadableStream({
        start: (controller) => {
          const encoder = new TextEncoder()
          Object.assign(window, {
            tell: (line: string, last: boolean) => {
              // In two pieces, as a network may cut it.
              controller.enqueue(encoder.encode(line.slice(0, 7)))
              controller.enqueue(encoder.encode(`${line.slice(7)}\n`))
              if (last) controller.close()
            },
            breakOff: () => controller.error(new TypeError('network error')),
          })
        },
      })
      return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } })
    }
  }, url)
}
const tell = (page: Page, message: object) =>
  page.evaluate(
    ([line, last]) => (window as never as { tell: (l: string, e: boolean) => void }).tell(line as string, last as boolean),
    [JSON.stringify(message), !('draft' in message)] as const,
  )
const sent = (page: Page) => page.evaluate(() => (window as never as { sent: Record<string, unknown> }).sent)

/** The latest entry of the sample notebook. */
const latest = (page: Page) =>
  page.evaluate(async () => (await (await fetch('/api/logs/')).json()).logs as Array<{ id: number; date: string; day_title: string }>)

const patchLog = (page: Page, id: number, body: object) =>
  page.evaluate(
    async ([logId, data]) => {
      const token = document.cookie.match(/csrftoken=([^;]+)/)![1]
      const res = await fetch(`/api/logs/${logId}/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': token },
        body: JSON.stringify(data),
      })
      if (!res.ok) throw new Error(await res.text())
    },
    [id, body] as const,
  )

test('a new article appears while it is being written', async ({ page }) => {
  await liveAnswer(page, '/api/logs/parse/')
  await start(page)
  const [entry] = await latest(page)
  const log = await page.evaluate(async (id) => (await fetch(`/api/logs/${id}/`)).json(), entry.id)
  await page.goto(`/app?date=${await emptyDay(page)}`)
  const field = page.getByLabel('Evening brain-dump')
  await field.fill('Fixed the login bug.')
  await page.getByRole('button', { name: 'Turn into an article' }).click()
  await expect.poll(() => sent(page)).toBeTruthy()
  await tell(page, { draft: { ...DRAFT, blocks: [] } })
  const sheet = page.locator('.live-sheet')
  await expect(sheet).toContainText('One line, one run')
  await tell(page, { draft: DRAFT })
  await expect(sheet).toContainText('by noon it was gone for good')
  await tell(page, { done: { log, notice: '' } })
  await expect(page.locator('.today-article__title')).toHaveText(entry.day_title)
  await expect(sheet).toHaveCount(0)
})

test('a live answer that fails or breaks off gives the notes back', async ({ page }) => {
  await liveAnswer(page, '/api/logs/parse/')
  await start(page)
  await page.goto(`/app?date=${await emptyDay(page)}`)
  const field = page.getByLabel('Evening brain-dump')
  await field.fill('Fixed the login bug.')
  await page.getByRole('button', { name: 'Turn into an article' }).click()
  await expect.poll(() => sent(page)).toBeTruthy()
  await tell(page, { draft: DRAFT })
  await expect(page.locator('.live-sheet')).toBeVisible()
  await tell(page, { failed: { status: 502, detail: 'The model is busy.' } })
  await expect(page.getByText('The model is busy.')).toBeVisible()
  await expect(page.locator('.live-sheet')).toHaveCount(0)
  await expect(field).toHaveValue('Fixed the login bug.')
  await expect(field).toBeEditable()

  await page.evaluate(() => delete (window as never as { sent?: object }).sent)
  await page.getByRole('button', { name: 'Turn into an article' }).click()
  await expect.poll(() => sent(page)).toBeTruthy()
  await page.evaluate(() => (window as never as { breakOff: () => void }).breakOff())
  await expect(page.getByText('server is not responding')).toBeVisible()
  // The server may have written the entry all the same, so nothing waits to be sent twice.
  await expect(field).toHaveValue('Fixed the login bug.')
})

test('an article is written again with a wish', async ({ page }) => {
  await liveAnswer(page, '/regenerate/')
  await start(page)
  await page.goto('/app')
  await page.getByRole('button', { name: 'Edit this dump' }).click()
  await page.getByRole('button', { name: 'Regenerate' }).click()
  const dialog = page.getByRole('dialog', { name: 'Write it again' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Shorter' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => sent(page)).toMatchObject({ wish: 'Shorter' })
  const before = await page.locator('.day-title').textContent()
  await tell(page, { draft: DRAFT })
  await expect(page.locator('.parsed-article-body')).toContainText('by noon it was gone for good')
  await expect(page.locator('.day-title')).toHaveText('One line, one run')
  // Stopped: the article is the old one again.
  await tell(page, { failed: { status: 409, code: 'stopped', detail: 'Stopped.' } })
  await expect(page.locator('.day-title')).toHaveText(before!)
  await expect(page.locator('.parsed-article-body')).not.toContainText('for good')

  await page.getByRole('button', { name: 'Regenerate' }).click()
  await dialog.getByLabel('Or in your own words').fill('More about the run')
  await page.keyboard.press('Enter')
  await expect.poll(() => sent(page)).toMatchObject({ wish: 'More about the run' })
})

test('the quick search finds pages, days, dates and projects', async ({ page, isMobile }) => {
  test.skip(isMobile, 'it opens from the keyboard and from the wide navigation')
  await start(page)
  const [entry] = await latest(page)
  await page.goto('/app/calendar')
  await page.getByRole('button', { name: 'Quick search' }).click()
  const field = page.getByRole('combobox')
  await expect(field).toBeFocused()
  await expect(page.getByRole('option', { name: entry.day_title })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(field).toBeHidden()

  await page.keyboard.press('Control+KeyK')
  await page.keyboard.type('connec')
  await expect(page.getByRole('option').first()).toHaveText('Settings: Connections')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/section=connections/)
  await expect(field).toBeHidden()
  // Another section while Settings are open.
  await page.keyboard.press('Control+KeyK')
  await page.keyboard.type('pillars')
  await page.keyboard.press('Enter')
  await expect(page.locator('.settings-sheet--pillars')).toBeVisible()

  await page.keyboard.press('Control+KeyK')
  await field.fill(entry.day_title.toLowerCase())
  await page.getByRole('option', { name: entry.day_title }).first().click()
  await expect(page).toHaveURL(new RegExp(`/app/articles/${entry.id}$`))
  await expect(field).toBeHidden()

  await page.keyboard.press('Control+KeyK')
  await field.fill('yesterday')
  await expect(page.getByRole('option').first()).toContainText('Open ')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/app\?date=20\d\d-\d\d-\d\d$/)
  await expect(field).toBeHidden()

  // Asked for again while it still folds away.
  await page.keyboard.press('Control+KeyK')
  await expect(field).toBeFocused()
  await page.waitForTimeout(500)
  await page.keyboard.press('Control+KeyK')
  await page.keyboard.press('Control+KeyK')
  await page.waitForTimeout(500)
  await expect(field).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(field).toBeHidden()

  const project = await page.evaluate(async () => (await (await fetch('/api/projects/')).json()).projects.at(-1))
  await page.keyboard.press('Control+KeyK')
  await field.fill(project.name)
  await page.getByRole('option', { name: project.name }).first().click()
  await expect(page.locator('.proj-hero-card__title')).toHaveText(project.name)

  await page.keyboard.press('Control+KeyK')
  await field.fill('zzz nothing')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/app\/log$/)
  await expect(page.locator('#log-archive-search')).toHaveValue('zzz nothing')
  await expect(page.getByText('No dumps matched your filter')).toBeVisible()
  await expect(field).toBeHidden()
  await page.keyboard.press('Control+KeyK')
  await field.fill('When did I last run?')
  await expect(page.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(page.locator('.log-answer')).toContainText('mention this')
})

test('typing on while the quick search is being answered keeps the page', async ({ page, isMobile }) => {
  test.skip(isMobile, 'it opens from the keyboard')
  await start(page)
  const [entry] = await latest(page)
  // The answer to the empty search has begun and is still on its way when the next letter stops it.
  await page.addInitScript(() => {
    const real = window.fetch
    window.fetch = async (input, init) => {
      if (!String(input).endsWith('/api/find/')) return real(input, init)
      const body = new ReadableStream({
        start: (controller) => {
          Object.assign(window, { answering: true })
          init!.signal!.addEventListener('abort', () => controller.error(new DOMException('Stopped', 'AbortError')))
        },
      })
      return new Response(body, { headers: { 'Content-Type': 'application/json' } })
    }
  })
  await page.goto('/app/calendar')
  await page.getByRole('button', { name: 'Quick search' }).click()
  await expect.poll(() => page.evaluate(() => 'answering' in window)).toBe(true)
  await page.getByRole('combobox').fill(entry.day_title)
  await expect(page.locator('[data-row^="day-"]').first()).toContainText(entry.day_title)
})

test('shortcuts and links work as in other pages', async ({ page, context, isMobile }) => {
  test.skip(isMobile, 'a keyboard and a mouse')
  await start(page)
  const [first, second] = await latest(page)
  await page.goto(`/app/articles/${first.id}`)
  await expect(page.locator('.day-title')).toHaveText(first.day_title)
  await page.keyboard.press('ArrowLeft')
  await expect(page).toHaveURL(new RegExp(`/${second.id}$`))
  await expect(page.locator('.day-title')).toHaveText(second.day_title)
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.day-title')).toHaveText(first.day_title)
  await page.keyboard.press('Shift+?')
  const keys = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(keys).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(keys).toBeHidden()

  await page.goto('/app/log')
  await page.locator('.archive-row-card').first().waitFor()
  await page.keyboard.press('/')
  await expect(page.locator('#log-archive-search')).toBeFocused()
  await expect(page.locator('#log-archive-search')).toHaveValue('')

  for (const [link, address] of [
    [page.locator('[data-tab=calendar]:visible'), /\/app\/calendar$/],
    [page.locator('.archive-entry-title a').first(), new RegExp(`/app/articles/${first.id}$`)],
  ] as const) {
    // The request of the new tab, and not its 'page' event: Playwright sometimes never sends that one,
    // though the tab is open and has loaded.
    await Promise.all([
      context.waitForEvent('request', (request) => request.isNavigationRequest() && address.test(request.url())),
      link.click({ modifiers: ['ControlOrMeta'] }),
    ])
    await expect(page).toHaveURL(/\/app\/log$/)
  }
})

test('the log shows what it found, and coming back finds the same place', async ({ page }) => {
  await start(page)
  const logs = await latest(page)
  const far = 'A long morning with many small things in it. '.repeat(12)
  await patchLog(page, logs[2].id, {
    article_blocks: [{ id: 'a', type: 'paragraph', text: `${far}Then the **heron** came. ${far}` }],
  })
  await page.goto('/app/log')
  await page.locator('#log-archive-search').fill('heron')
  await expect(page.locator('.archive-row-card')).toHaveCount(1)
  await expect(page.locator('.archive-entry-excerpt mark')).toHaveText('heron')
  await page.locator('#log-archive-search').fill('')
  await expect(page.locator('.archive-row-card').nth(8)).toBeVisible()

  const row = page.locator('.archive-row-card').nth(8)
  // In the middle, so that the click itself does not scroll.
  await row.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await page.waitForTimeout(300)
  const place = await page.evaluate(() => window.scrollY)
  expect(place).toBeGreaterThan(200)
  await row.locator('.archive-entry-title a').click()
  await expect(page.locator('.day-title')).toBeVisible()
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  await page.locator('.reader-back-btn').click()
  await expect(row).toBeInViewport()
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - place)).toBeLessThan(3)
})

test('a question goes on from the answer', async ({ page }) => {
  await start(page)
  await page.goto('/app/log')
  await page.locator('#log-archive-search').fill('When did I last run?')
  await page.keyboard.press('Enter')
  await expect(page.locator('.log-answer')).toHaveCount(1)
  const asked = page.waitForRequest('**/api/logs/ask/')
  await page.getByLabel('Ask further').fill('And how far')
  await page.keyboard.press('Enter')
  const body = (await asked).postDataJSON()
  expect(body).toMatchObject({ question: 'And how far', earlier: [{ question: 'When did I last run?' }] })
  await expect(page.locator('.log-answer')).toHaveCount(2)
  await expect(page.locator('.log-exchange__question')).toHaveText('And how far')
  await expect(page.getByLabel('Ask further')).toHaveValue('')
  await expect(page.locator('.log-answer.is-waiting')).toHaveCount(0)
  // The conversation is still there after reading one of its days.
  await page.locator('.archive-entry-title a').first().click()
  await page.locator('.reader-back-btn').click()
  await expect(page.locator('.log-answer')).toHaveCount(2)
  await page.locator('#log-archive-search').fill('')
  await expect(page.locator('.log-answer')).toHaveCount(0)
})

test('an article has links, whole photos, a title to change and a copy', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await start(page)
  const [entry] = await latest(page)
  await patchLog(page, entry.id, {
    article_blocks: [
      { id: 'a', type: 'h2', text: 'Reading' },
      {
        id: 'b',
        type: 'paragraph',
        text: 'Read **[the guide](https://example.com/a_(b))** and https://example.com/x?y=1. Not [this](javascript:alert(1)).',
      },
      { id: 'c', type: 'photo', image_url: 'tulips', caption: 'Tulips' },
      { id: 'd', type: 'list', items: ['One <b>', 'Two'] },
    ],
  })
  await page.goto(`/app/articles/${entry.id}`)
  const links = page.locator('.reader-blocks-flow .text-link')
  await expect(links).toHaveCount(2)
  await expect(links.nth(0)).toHaveAttribute('href', 'https://example.com/a_(b)')
  await expect(links.nth(1)).toHaveAttribute('href', 'https://example.com/x?y=1')
  await expect(links.nth(1)).toHaveAttribute('rel', /noopener/)

  await page.locator('.reader-photo-full__img-wrap').click()
  const viewer = page.locator('.photo-viewer')
  await expect(viewer).toBeVisible()
  await page.waitForTimeout(600)
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)

  await page.locator('.day-title').click()
  const field = page.getByLabel('Title of the day')
  await expect(field).toBeFocused()
  await field.fill('Thrown away')
  await field.press('Escape')
  await expect(page.locator('.day-title')).toHaveText(entry.day_title)
  await page.locator('.day-title').click()
  await field.fill('A day of reading')
  const saved = page.waitForResponse((res) => res.request().method() === 'PATCH')
  await field.press('Enter')
  expect((await saved).ok()).toBe(true)
  await page.reload()
  await expect(page.locator('.day-title')).toHaveText('A day of reading')

  const copy = async (name: string) => {
    await page.getByRole('button', { name: 'More actions for this entry' }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
    await expect(page.getByText('Copied.').first()).toBeVisible()
    return page.evaluate(async () => {
      const [item] = await navigator.clipboard.read()
      const read = async (type: string) => (item.types.includes(type) ? (await item.getType(type)).text() : '')
      return { html: await read('text/html'), plain: (await read('text/plain')).replaceAll('\r\n', '\n') }
    })
  }
  const formatted = await copy('Copy')
  expect(formatted.html).toContain('<strong><a href="https://example.com/a_(b)"')
  expect(formatted.html).toContain('One &lt;b&gt;')
  expect(formatted.plain).toContain('A day of reading')
  expect(formatted.plain).toContain('• Two')
  const { plain } = await copy('Copy as Markdown')
  expect(plain).toContain('# A day of reading')
  expect(plain).toContain('**[the guide](https://example.com/a_(b))**')
  expect(plain).toContain('- One <b>\n- Two')
  expect(plain).not.toContain('data:')
})

test('a project update is copied, and the project is in the address', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await start(page)
  const project = await page.evaluate(async () => (await (await fetch('/api/projects/')).json()).projects.at(-1))
  await page.goto(`/app/projects?project=${project.id}`)
  await expect(page.locator('.proj-hero-card__title')).toHaveText(project.name)
  const [update] = project.changelogs
  const menu = page.getByRole('button', { name: `Actions for ${update.version_or_tag}` })
  await menu.hover()
  await page.waitForTimeout(300)
  await menu.click()
  await page.getByRole('menuitem', { name: 'Copy as Markdown' }).click()
  await expect(page.getByText('Copied.')).toBeVisible()
  const text = await page.evaluate(() => navigator.clipboard.readText().then((text) => text.replaceAll('\r\n', '\n')))
  expect(text).toContain(`# ${update.version_or_tag} · ${update.title}`)
  expect(text).toMatch(/\n- \*\*Added:\*\* /i)
})

test('a finger turns the month', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'only the phone calendar')
  await start(page)
  await page.goto('/app/calendar')
  const weeks = page.locator('.cal-mobile-weeks')
  await weeks.waitFor()
  await page.waitForTimeout(400)
  const month = () => page.locator('.cal-mobile-layout .cal-mobile-day:not(.is-outside)').first().getAttribute('data-date')
  const now = await month()
  const box = (await weeks.boundingBox())!
  const touch = await page.context().newCDPSession(page)
  const swipe = async (dx: number, dy = 0) => {
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
    for (let i = 1; i <= 8; i++) {
      const point = { x: at.x + (dx * i) / 8, y: at.y + (dy * i) / 8 }
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] })
      await page.waitForTimeout(16)
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await swipe(130)
  await expect.poll(month).not.toBe(now)
  // The day under the finger was not pressed.
  await expect(page.locator('.is-sheet-closed')).toBeVisible()
  await page.waitForTimeout(400)
  await swipe(-130)
  await expect.poll(month).toBe(now)
  await page.waitForTimeout(400)
  await swipe(10, 90)
  await page.waitForTimeout(500)
  expect(await month()).toBe(now)
  await expect(weeks).toHaveCSS('opacity', '1')
})

test('files wait on the prompt bar and go into the entry', async ({ page }) => {
  await start(page)
  const day = await emptyDay(page)
  await page.goto(`/app?date=${day}`)
  const files = page.getByRole('list', { name: 'Photos and files' })
  await page.locator('.dump-composer-card input[type=file]').setInputFiles([
    { name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF plan') },
    { name: 'ideas.txt', mimeType: 'text/plain', buffer: Buffer.from('ideas') },
  ])
  await expect(files.getByRole('button')).toHaveCount(2)
  // They are on the server already.
  await page.reload()
  await files.getByRole('button', { name: 'Remove ideas.txt' }).click()
  await expect(files.getByRole('listitem')).toHaveCount(1)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(files.getByRole('listitem')).toHaveCount(2)
  await files.getByRole('button', { name: 'Remove ideas.txt' }).click()

  const field = page.locator('.dump-composer-card textarea')
  await field.fill('Fixed the login bug')
  await field.press('Control+Enter')
  await expect(page.getByText('1 photo or file attached')).toBeVisible({ timeout: 15000 })
  await expect(files).toBeHidden()

  // Later ones join the entry without a word.
  await expect(field).toBeEditable()
  await page.locator('.dump-composer-card input[type=file]').setInputFiles([
    { name: 'later.txt', mimeType: 'text/plain', buffer: Buffer.from('later') },
  ])
  await expect(files.getByRole('listitem')).toHaveCount(1)
  await page.locator('.dump-parse-submit-btn').click()
  await expect(page.getByText('2 photos and files attached')).toBeVisible()
  await page.getByRole('link', { name: 'Read article' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: /later\.txt/ }).click()
  expect((await download).suggestedFilename()).toBe('later.txt')
})

test('the navigation itself opens into the search and folds back', async ({ page, isMobile }) => {
  test.skip(isMobile, 'there is no wide navigation')
  await start(page)
  await page.goto('/app/calendar')
  const nav = page.locator('.ws-top-nav-wrap > .ws-top-nav')
  await page.getByRole('button', { name: 'Quick search' }).click()
  const island = page.locator('.nav-island')
  await expect(nav).toHaveCSS('opacity', '0')
  await expect.poll(async () => (await island.boundingBox())!.height).toBeGreaterThan(300)
  await expect.poll(async () => (await island.boundingBox())!.y).toBe((await nav.boundingBox())!.y)
  // The page that opens has a bar of its own, and the search folds into that one.
  await page.keyboard.type('settings')
  await page.keyboard.press('Enter')
  await expect(island).toBeHidden()
  await expect(nav).toHaveCSS('opacity', '1')
})

test('a month turned quickly twice leaves one month', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the wide calendar')
  await start(page)
  await page.goto('/app/calendar')
  await page.getByRole('button', { name: 'Previous month' }).click()
  await page.waitForTimeout(200)
  await page.getByRole('button', { name: 'Next month' }).click()
  await expect(page.locator('[data-leaving]')).toHaveCount(0)
  await expect(page.locator('.cal-weeks-stack')).toHaveCount(1)
  await expect(page.locator('.cal-weeks-stack')).toHaveCSS('clip-path', 'none')
})

test('a menu grows out of its button, and a dialog goes on from it', async ({ page }) => {
  await start(page)
  await page.goto('/app/projects')
  const button = page.getByRole('button', { name: 'Actions for Folio' })
  await page.locator('.proj-card', { hasText: 'Folio' }).click()
  await button.click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await expect(button).toHaveCSS('opacity', '0')
  await page.keyboard.press('Escape')
  await expect(page.locator('.menu-card')).toHaveCount(0)
  await expect(button).toHaveCSS('opacity', '1')
  await expect(button).toBeFocused()

  await button.click()
  await page.getByRole('menuitem', { name: 'Share project' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.locator('.menu-card')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(button).toHaveCSS('opacity', '1')
})

test('the pillars open out of their button', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the button is not in the bar of a phone')
  await start(page)
  await page.goto('/app')
  const button = page.locator('.dump-pillars-popover-wrap > .dump-pillars-selector')
  await button.click()
  const card = page.getByRole('region', { name: 'Active Focus Pillars' })
  await expect(card.getByRole('listitem')).toHaveCount(3)
  const [from, to] = [(await button.boundingBox())!, (await card.boundingBox())!]
  expect(Math.abs(from.x - to.x)).toBeLessThan(2)
  expect(Math.abs(from.y - to.y)).toBeLessThan(2)
  await card.getByTitle('Close').click()
  await expect(page.locator('.menu-card')).toHaveCount(0)
  await expect(button).toHaveCSS('opacity', '1')
})

test('a month turns at once, and its arrows stay in their place', async ({ page }) => {
  await start(page)
  await page.goto('/app/calendar')
  await expect(page.locator('.cal-cell--high, .cal-mobile-day.cal-cell--high').locator('visible=true').first()).toBeVisible()
  // From here on the server never answers.
  await page.route('**/api/calendar/**', () => {})
  const title = page.locator('h1 .month-name').locator('visible=true')
  const back = page.getByRole('button', { name: 'Previous month' })
  const place = await back.boundingBox()
  for (let turned = 1; turned <= 12; turned++) {
    const before = await title.textContent()
    await back.click()
    await expect(title).not.toHaveText(before!, { timeout: 400 })
    expect(await back.boundingBox()).toEqual(place)
  }
  await expect(page.locator('[data-leaving]')).toHaveCount(0)
  await expect(page.locator('[data-date]').locator('visible=true').nth(27)).toBeVisible()
})

test('whoever was here last sees their page before the server answers', async ({ page }) => {
  await start(page)
  await page.goto('/app/log')
  const rows = page.locator('.archive-entry-title')
  await expect(rows.first()).toBeVisible()
  await page.route('**/api/auth/me/', () => {})
  await page.reload()
  await expect(rows.first()).toBeVisible()
  // Pages that were open before come back without the server.
  await page.locator('nav a:visible', { hasText: 'Projects' }).first().click()
  await expect(page.locator('.proj-devlog-col')).toBeVisible()
  await page.route('**/api/logs/**', () => {})
  await page.route('**/api/projects/**', () => {})
  await page.locator('nav a:visible', { hasText: 'Log' }).first().click()
  await expect(rows.first()).toBeVisible()
  await page.locator('nav a:visible', { hasText: 'Projects' }).first().click()
  await expect(page.locator('.proj-devlog-col')).toBeVisible()
})

test('a session that has ended leads to the form', async ({ page, context }) => {
  await start(page)
  await page.goto('/app/calendar')
  await expect(page.locator('[data-date]').locator('visible=true').first()).toBeVisible()
  await context.clearCookies({ name: 'sessionid' })
  await page.reload()
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible()
  await expect(page.locator('[data-date]')).toHaveCount(0)
})
