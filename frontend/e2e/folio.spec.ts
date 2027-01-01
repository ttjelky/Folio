import { expect, test } from '@playwright/test'

import { atHour, emptyDay, start } from './helpers.ts'

test('by day everything goes to the notes, and the evening makes an entry of them', async ({ page, context }) => {
  await start(page)
  const today = await page.evaluate(async () => {
    const token = document.cookie.match(/csrftoken=([^;]+)/)![1]
    const { today } = await (await fetch('/api/calendar/')).json()
    const { log } = await (await fetch(`/api/logs/by-date/${today}/`)).json()
    await fetch(`/api/logs/${log.id}/`, { method: 'DELETE', headers: { 'X-CSRFToken': token } })
    return today as string
  })
  await page.evaluate(() => navigator.serviceWorker.ready)
  await atHour(page, 11)
  await page.goto('/app')
  const field = page.getByLabel('Evening brain-dump')
  const rows = page.locator('.day-notes li')
  const entry = () =>
    page.evaluate(async (date) => (await (await fetch(`/api/logs/by-date/${date}/`)).json()).log, today)
  await expect(page.getByRole('button', { name: 'Turn into an article' })).toHaveCount(0)
  await field.fill('Fixed the login bug.')
  await page.getByRole('button', { name: 'Keep it as a note' }).click()
  await expect(rows).toHaveCount(1)
  await field.fill('Ran 5km.')
  await field.press('Control+Enter')
  await expect(rows).toHaveCount(2)
  await expect(field).toHaveValue('')

  // Without a connection it waits, and is still only a note afterwards.
  await context.setOffline(true)
  await field.fill('Read a book.')
  await field.press('Control+Enter')
  await expect(field).toHaveValue('')
  await context.setOffline(false)
  await expect(rows).toHaveCount(3)
  expect(await entry()).toBeNull()

  await atHour(page, 20)
  await page.reload()
  await page.getByRole('button', { name: 'Turn into an article' }).click()
  await expect(page.locator('.today-card .today-list__row')).toHaveCount(3)
  await expect(rows).toHaveCount(0)
})

test('after midnight Dump is still about the day that has ended', async ({ page }) => {
  await start(page)
  const now = new Date()
  const asked: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/dump/')) asked.push(request.url())
  })
  await atHour(page, 1)
  await page.goto('/app')
  await expect(page.locator('.dump-composer-card')).toBeVisible()
  const pad = (n: number) => String(n).padStart(2, '0')
  now.setDate(now.getDate() - 1)
  const yesterday = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  expect(asked.every((url) => url.includes(yesterday))).toBe(true)
  await page.locator('.dump-composer-textarea').fill('One more thing')
  await expect(page.getByRole('button', { name: 'Keep', exact: true })).toBeVisible()
})

test('notes become an entry with a score', async ({ page }) => {
  await start(page)
  await page.goto(`/app?date=${await emptyDay(page)}`)
  await page.getByLabel('Evening brain-dump').fill('Fixed the login bug. Ran 5km.')
  await page.getByRole('button', { name: 'Turn into an article' }).click()
  await expect(page.locator('.today-card .today-list__row')).toHaveCount(2)
  await expect(page.locator('.done-score')).toContainText('pts')
})

test('notes written offline are sent once, when the connection is back', async ({ page, context }) => {
  await start(page)
  const day = await emptyDay(page)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await context.setOffline(true)
  await page.goto(`/app?date=${day}`)
  await page.getByLabel('Evening brain-dump').fill('Wrote this on the train.')
  await page.getByRole('button', { name: 'Turn into an article' }).click()
  await expect(page.getByText('will be sent once you are online')).toBeAttached()
  await expect(page.getByLabel('Evening brain-dump')).toHaveValue('')

  await context.setOffline(false)
  await expect(page.locator('.today-card .today-list__row')).toHaveCount(1)
  const log = await page.evaluate(
    async (date) => (await (await fetch(`/api/logs/by-date/${date}/`)).json()).log,
    day,
  )
  expect(log.raw_brain_dump).toBe('Wrote this on the train.')
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('outbox')))).toEqual([])
})

test('done items and a photo go into a project update that can be shared', async ({ page, browser, isMobile }) => {
  await start(page)
  await page.goto('/app/projects')
  await page.locator('.proj-card', { hasText: 'Folio' }).click()
  // A phone has one row of buttons, and a menu with the rest of them.
  if (isMobile) await page.getByRole('button', { name: 'More for this update' }).click()
  await page.getByRole(isMobile ? 'menuitem' : 'button', { name: /done items? from your days/ }).click()
  await expect(page.locator('#proj-ai-dump-input')).toHaveValue(/^- /)
  await page.locator('.proj-composer-card input[type=file]').setInputFiles('public/icon-192.png')
  await expect(page.locator('.proj-composer-card .photo-print img')).toHaveCount(1)
  await page.getByRole('button', { name: 'Structure & publish' }).click()
  await expect(page.locator('.changelog-card .update-photos img')).toHaveCount(1)
  await expect(page.getByRole('button', { name: /from your days/ })).toHaveCount(0)

  await page.getByRole('button', { name: 'Actions for Folio' }).click()
  await page.getByRole('menuitem', { name: 'Share project' }).click()
  await page.getByRole('button', { name: 'Create link' }).click()
  const link = await page.getByLabel('Public link').inputValue()

  const visitor = await (await browser.newContext()).newPage()
  await visitor.goto(link)
  await expect(visitor.getByRole('heading', { name: 'Folio', exact: true })).toBeVisible()
  const photo = visitor.locator('.update-photos img')
  await expect(photo).toBeVisible()
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)

  // The photo opens on the page itself and goes back into its print.
  await photo.click()
  const viewer = visitor.getByRole('dialog', { name: /photo 1/ })
  await expect(viewer.getByRole('img')).toBeVisible()
  await expect(photo).toBeHidden()
  await visitor.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(photo).toBeVisible()
  expect(visitor.context().pages()).toHaveLength(1)

  await page.getByRole('button', { name: 'Stop sharing' }).click()
  await expect(page.getByRole('button', { name: 'Create link' })).toBeVisible()
  await visitor.reload()
  await expect(visitor.getByText('This page is closed')).toBeVisible()
})

test('the notes of an update grow with their text', async ({ page }) => {
  await start(page)
  await page.goto('/app/projects')
  const field = page.locator('#proj-ai-dump-input')
  const height = async () => (await field.boundingBox())!.height
  await expect(field).toHaveCSS('resize', 'none')
  const before = await height()
  await field.fill('One more line.\n'.repeat(12))
  await expect.poll(height).toBeGreaterThan(before * 2)
})

test('coming back to Dump shows the day at once, with what changed meanwhile', async ({ page }) => {
  await start(page)
  await page.goto('/app')
  const rows = page.locator('.today-card .today-list__row')
  await expect(rows.first()).toBeVisible()
  const count = await rows.count()
  const goTo = (name: string) => page.locator('nav a:visible', { hasText: name }).first().click()

  // The server is slow: what was here is shown without waiting for it.
  await page.route('**/api/dump/**', async (route) => {
    await new Promise((done) => setTimeout(done, 3000))
    await route.continue()
  })
  await goTo('Calendar')
  await expect(rows).toHaveCount(0)
  await goTo('Dump')
  await expect(rows).toHaveCount(count, { timeout: 1500 })
  await page.unrouteAll({ behavior: 'ignoreErrors' })

  // Another device adds an item: the page shows it after it has asked the server.
  await goTo('Calendar')
  await page.evaluate(async () => {
    const token = document.cookie.match(/csrftoken=([^;]+)/)![1]
    const { today } = await (await fetch('/api/calendar/')).json()
    const { log } = await (await fetch(`/api/logs/by-date/${today}/`)).json()
    await fetch(`/api/logs/${log.id}/items/`, {
      method: 'POST',
      headers: { 'X-CSRFToken': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'From the phone', effort: 1 }),
    })
  })
  await goTo('Dump')
  await expect(rows.filter({ hasText: 'From the phone' })).toBeVisible()
})

test('the desk is as it was left after another page', async ({ page }) => {
  await start(page)
  await page.goto('/app')
  const places = () =>
    page.locator('.desk-item').evaluateAll((all) => all.map((el) => (el as HTMLElement).style.transform))
  // Lying still: twice the same.
  let last = ''
  await expect
    .poll(async () => {
      const now = (await places()).join()
      const still = now !== '' && now === last
      last = now
      return still
    }, { intervals: [500], timeout: 20_000 })
    .toBe(true)
  await page.locator('[data-tab=log]:visible').click()
  await expect(page.locator('.desk-item')).toHaveCount(0)
  await page.locator('[data-tab=dump]:visible').click()
  await expect(page.locator('.desk-item').first()).toBeAttached()
  expect((await places()).join()).toBe(last)
})

test('the log answers a question with days', async ({ page }) => {
  await start(page)
  await page.goto('/app/log')
  await page.locator('#log-archive-search').fill('When did I last run?')
  await page.getByRole('button', { name: 'Ask', exact: true }).click()
  await expect(page.locator('.log-answer')).toContainText('mention this')
  await expect(page.locator('.archive-row-card').first()).toBeVisible()
  await page.locator('#log-archive-search').fill('')
  await expect(page.locator('.trajectory-card')).toBeVisible()
})

test('the calendar looks back at a week', async ({ page, isMobile }) => {
  await start(page)
  await page.goto('/app/calendar')
  if (isMobile) {
    const today = await page.evaluate(async () => (await (await fetch('/api/calendar/')).json()).today)
    await page.locator(`.cal-mobile-week [data-date="${today}"]`).click()
    await page.getByRole('button', { name: 'Show the day on the full screen' }).press('Enter')
  }
  await page.locator('.cal-week-box__more:visible').click()
  const dialog = page.getByRole('dialog', { name: /–/ })
  await expect(dialog.locator('.week-balance li')).toHaveCount(3)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toBeHidden()
})

test('the open day in the calendar shows as many items as fit', async ({ page, isMobile }) => {
  test.skip(isMobile, 'on a phone the day is a sheet that scrolls')
  await start(page)
  const count = await page.evaluate(async () => {
    const { today } = await (await fetch('/api/calendar/')).json()
    const { log } = await (await fetch(`/api/logs/by-date/${today}/`)).json()
    const token = document.cookie.match(/csrftoken=([^;]+)/)![1]
    for (const title of ['Called my sister', 'Cooked a dinner', 'Cleaned the desk', 'Wrote a letter']) {
      await fetch(`/api/logs/${log.id}/items/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': token },
        body: JSON.stringify({ title, effort: 1 }),
      })
    }
    return log.items.length + 4
  })

  await page.setViewportSize({ width: 1440, height: 1500 })
  await page.goto('/app/calendar')
  const rows = page.locator('.cal-inspector-items .cal-task-tile:visible')
  const more = page.locator('.cal-inspector-items .today-list__more')
  await expect(rows).toHaveCount(count)
  await expect(more).toBeHidden()

  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(more).toBeVisible()
  const [list, button] = [await page.locator('.cal-inspector-items__list').first().boundingBox(), await more.boundingBox()]
  expect(button!.y + button!.height).toBeLessThanOrEqual(list!.y + list!.height + 1)
  expect(await rows.count()).toBeGreaterThan(2)
})

test('on a phone the prompt bar stands above the keyboard', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'only a phone has a keyboard on the screen')
  await start(page)
  await atHour(page, 20)
  await page.goto('/app')
  const field = page.getByLabel('Add to this entry').first()
  const bar = page.locator('.dump-composer-card')
  await field.click()
  // iOS zooms into a field with smaller text.
  expect(await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16)

  /** Playwright has no keyboard on the screen, so the page is told that the visible part is smaller. */
  const showOnly = (height: number | null) =>
    page.evaluate((h) => {
      const view = window.visualViewport!
      if (h === null) delete (view as { height?: number }).height
      else Object.defineProperty(view, 'height', { value: h, configurable: true })
      view.dispatchEvent(new Event('resize'))
    }, height)
  const bottom = async () => {
    const box = (await bar.boundingBox())!
    return Math.round(box.y + box.height)
  }

  await showOnly(400)
  await expect.poll(bottom).toBe(392)
  await field.fill(Array.from({ length: 30 }, (_, i) => `Line ${i}`).join('\n'))
  await expect.poll(bottom).toBe(392)
  expect((await bar.boundingBox())!.y).toBeGreaterThanOrEqual(0)

  // The buttons work and leave the keyboard open.
  await field.fill('Ran 5km')
  await page.getByRole('button', { name: 'Keep' }).click()
  await expect(page.locator('.day-notes li')).toHaveCount(1)
  await expect(field).toBeFocused()

  // The sheet of notes stands on the bar, also when the bar grows, and goes back with it.
  const gap = async () => {
    const sheet = (await page.locator('.day-notes').boundingBox())!
    return Math.round(sheet.y + sheet.height - (await bar.boundingBox())!.y)
  }
  await expect.poll(gap).toBe(28)
  await field.fill('One\nTwo\nThree')
  await expect.poll(gap).toBe(28)
  await showOnly(330)
  await expect.poll(bottom).toBe(322)
  await expect.poll(gap).toBe(28)
  await expect(page.locator('.ws-mobile-nav')).toBeHidden()
  await field.fill('')

  await showOnly(null)
  await expect.poll(gap).toBe(28)
  await expect(bar).not.toHaveClass(/is-docked/)
  await expect(page.locator('.ws-mobile-nav')).toBeVisible()
})

test('the reminder is saved and a password link can be asked for', async ({ page }) => {
  await start(page)
  await page.goto('/app/settings')
  await page.getByRole('button', { name: 'Day and reminders' }).click()
  await page.getByRole('switch', { name: 'Evening reminder' }).click()
  await expect(page.getByLabel('Reminder time')).toHaveValue('20:30')
  await page.getByLabel('Reminder time').fill('21:15')
  await page.getByLabel('Reminder time').blur()
  await page.waitForResponse((res) => res.url().endsWith('/api/settings/') && res.ok())
  await page.reload()
  await expect(page.getByLabel('Reminder time')).toHaveValue('21:15')

  await page.getByRole('button', { name: 'Account and data' }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.waitForURL('/')
  await page.goto('/login')
  await page.getByRole('link', { name: 'Forgot password?' }).click()
  await page.getByLabel('Email').fill('nobody@example.com')
  await page.getByRole('button', { name: 'Email me a link' }).click()
  await expect(page.getByRole('status')).toContainText('the link is on its way')
})

test('kept notes leave no copies behind, also a long one', async ({ page }) => {
  await start(page)
  await page.goto(`/app?date=${await emptyDay(page)}`)
  const field = page.getByLabel('Evening brain-dump')
  // A flight is too short to be looked for, so the page counts them.
  await page.evaluate(() => {
    const counter = window as { flights?: number }
    counter.flights = 0
    new MutationObserver((changes) => {
      for (const node of changes.flatMap((change) => [...change.addedNodes])) {
        if (node instanceof Element && node.matches('.note-flyer')) counter.flights! += 1
      }
    }).observe(document.body, { childList: true, subtree: true })
  })
  const long = Array.from({ length: 12 }, (_, i) => `Line ${i}`).join('\n')
  for (const [i, text] of ['Ran 5km.', long].entries()) {
    await field.fill(text)
    await page.getByRole('button', { name: 'Keep', exact: true }).click()
    await expect(page.locator('.day-notes li')).toHaveCount(i + 1)
    await expect(page.locator('.note-flyer')).toHaveCount(0)
    expect(await page.evaluate(() => (window as { flights?: number }).flights)).toBe(i + 1)
  }
  for (const left of [1, 0]) {
    await page.getByRole('button', { name: /Remove the note/ }).first().click()
    await expect(page.locator('.day-notes li')).toHaveCount(left)
  }
  await expect(page.locator('.day-notes')).toHaveCount(0)
})

test('older notes are folded, and the page scrolls instead of the sheet', async ({ page }) => {
  await start(page)
  const day = await emptyDay(page)
  await page.evaluate(async (date) => {
    const token = document.cookie.match(/csrftoken=([^;]+)/)![1]
    for (let i = 1; i <= 12; i += 1) {
      await fetch('/api/notes/', {
        method: 'POST',
        headers: { 'X-CSRFToken': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, text: `Note number ${i}.` }),
      })
    }
  }, day)
  await page.goto(`/app?date=${day}`)
  const rows = page.locator('.day-notes li')
  await expect(rows.last()).toContainText('Note number 12.')
  await expect(rows.filter({ hasText: 'Note number 1.' })).toHaveCount(0)

  await page.getByRole('button', { name: /earlier notes/ }).click()
  await expect(rows).toHaveCount(12)
  const submit = page.getByRole('button', { name: 'Turn into an article' })
  await submit.scrollIntoViewIfNeeded()
  await expect(submit).toBeInViewport({ ratio: 1 })
  await page.getByRole('button', { name: 'Show less' }).click()
  await expect(rows.filter({ hasText: 'Note number 1.' })).toHaveCount(0)
})

test('notes kept during the day become one entry, and regenerating keeps edits', async ({ page }) => {
  await start(page)
  await page.goto(`/app?date=${await emptyDay(page)}`)
  const field = page.getByLabel('Evening brain-dump')
  for (const line of ['Fixed the login bug.', 'Ran 5km.']) {
    await field.fill(line)
    await page.getByRole('button', { name: 'Keep', exact: true }).click()
    await expect(page.locator('.day-notes li').filter({ hasText: line })).toBeVisible()
    await expect(field).toHaveValue('')
  }
  await page.reload()
  await expect(page.locator('.day-notes li')).toHaveCount(2)
  await page.getByRole('button', { name: 'Turn into an article' }).click()
  await expect(page.locator('.today-card .today-list__row')).toHaveCount(2)
  await expect(page.locator('.day-notes')).toHaveCount(0)

  // Everything about the day, as the server has it.
  const kept = await page.evaluate(async () => {
    const token = document.cookie.match(/csrftoken=([^;]+)/)![1]
    const send = async (url: string, method: string, body: object = {}) =>
      (
        await fetch(url, {
          method,
          headers: { 'X-CSRFToken': token, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      ).json()
    const date = new URLSearchParams(location.search).get('date')
    const { log } = await (await fetch(`/api/logs/by-date/${date}/`)).json()
    await send(`/api/logs/${log.id}/items/${log.items[0].id}/`, 'PATCH', { title: 'Login works' })
    const titles = (day: { items: Array<{ title: string }> }) => day.items.map((item) => item.title)
    const again = titles(await send(`/api/logs/${log.id}/regenerate/`, 'POST'))
    const restored = titles(await send(`/api/logs/${log.id}/restore/`, 'POST'))
    return { again, restored }
  })
  expect(kept.again).toEqual(['Login works', 'Ran 5km'])
  expect(kept.restored).toEqual(kept.again)
})

test('the log looks back at a year', async ({ page }) => {
  await start(page)
  await page.goto('/app/log')
  await page.getByRole('button', { name: 'Your year' }).click()
  const dialog = page.getByRole('dialog', { name: /^Your \d{4}$/ })
  await expect(dialog).toContainText('Where the effort went')
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toBeHidden()
})

test('a downloaded copy comes back and an account can be deleted', async ({ page }) => {
  const email = await start(page)
  await page.goto('/app/settings?section=account')
  const copy = await page.request.get('/api/settings/export/')
  await page
    .getByLabel('File from Folio')
    .setInputFiles({ name: 'folio.zip', mimeType: 'application/zip', buffer: await copy.body() })
  await expect(page.getByText('you already have stayed as they are')).toBeVisible()

  await page.getByRole('button', { name: 'Delete account' }).click()
  await page.getByLabel('Your password').fill('QuietNotebook!2026')
  await page.getByRole('button', { name: 'Delete everything' }).click()
  await page.waitForURL('/')
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill('QuietNotebook!2026')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/login/)
})

test('the first page and the account speak Ukrainian', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What did you do today?')
  await page.getByRole('button', { name: 'Українська' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Що ви сьогодні зробили?')
  await expect(page.locator('html')).toHaveAttribute('lang', 'uk')

  await page.goto('/privacy')
  await expect(page.getByRole('heading', { name: 'Приватність' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Google API Services User Data Policy' })).toBeVisible()
  await page.goto('/')
  await page.getByRole('link', { name: 'Почати писати' }).first().click()
  await page.getByLabel('Пошта').fill(`${test.info().project.name}-uk-${Date.now()}@example.com`)
  await page.getByLabel('Пароль', { exact: true }).fill('QuietNotebook!2026')
  await page.getByRole('button', { name: 'Створити акаунт' }).click()
  await page.waitForURL('**/onboarding')

  await page.goto('/app/settings?section=look')
  await page.getByRole('radio', { name: 'English' }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
})

test('the dark theme is chosen in Settings and stays, and Auto follows the device', async ({ page }) => {
  const canvas = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  await page.emulateMedia({ colorScheme: 'light' })
  await start(page)
  await page.goto('/app/settings?section=look')
  const light = await canvas()
  await page.getByRole('radio', { name: 'Dark' }).click()
  const dark = await canvas()
  expect(dark).not.toBe(light)
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true')
  expect(await canvas()).toBe(dark)

  await page.getByRole('radio', { name: 'Auto' }).click()
  expect(await canvas()).toBe(light)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(canvas).toBe(dark)
})

test('coming back from an article finds the calendar and the log as they were', async ({ page, isMobile }) => {
  await start(page)
  // The sample days are recent, so the month before gets two of its own.
  await page.evaluate(async () => {
    const token = document.cookie.match(/csrftoken=([^;]+)/)![1]
    const { today } = await (await fetch('/api/calendar/')).json()
    const month = new Date(`${today.slice(0, 7)}-01T12:00:00Z`)
    month.setUTCMonth(month.getUTCMonth() - 1)
    for (const day of ['10', '11']) {
      await fetch('/api/logs/', {
        method: 'POST',
        headers: { 'X-CSRFToken': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: `${month.toISOString().slice(0, 7)}-${day}`,
          day_title: `Day ${day}`,
          article_markdown: 'A quiet day.',
          items: [{ title: 'Read a book', effort: 2, pillar_id: null, duration_mins: null }],
        }),
      })
    }
  })
  await page.goto('/app/calendar')
  await page.getByRole('button', { name: 'Previous month' }).filter({ visible: true }).click()
  const title = page.locator(isMobile ? '.cal-mobile-title' : '.cal-month-title')
  const now = await page.evaluate(async () => (await (await fetch('/api/calendar/')).json()).month_name)
  await expect(title).not.toContainText(now.split(' ')[0])
  const month = await title.innerText()
  const day = page.locator(isMobile ? '.cal-mobile-day:not(.is-outside)' : '.cal-cell:not(.is-outside)').and(page.locator('[aria-label*="points"]'))
  await day.first().click()
  await expect(day.first()).toHaveAttribute('aria-pressed', 'true')
  const date = await day.first().getAttribute('data-date')
  if (isMobile) {
    await page.getByRole('button', { name: 'Show the day on the full screen' }).click()
    await page.getByRole('link', { name: 'Open article page' }).click()
  } else await day.first().click()
  await expect(page.locator('.reader-display-title')).toBeVisible()
  await expect(page.locator('nav a:visible[aria-current=page]')).toHaveText('Calendar')
  await page.locator('.reader-back-btn').click()
  await expect(title).toHaveText(month)
  if (!isMobile) await expect(page.locator(`[data-date="${date}"]`).filter({ visible: true })).toHaveAttribute('aria-pressed', 'true')

  await page.locator('nav a:visible', { hasText: 'Log' }).first().click()
  const pill = page.locator('.log-filter-pill', { hasText: 'Health' })
  await pill.click()
  await page.locator('.archive-entry-title a').first().click()
  await page.goBack()
  await expect(pill).toHaveAttribute('aria-pressed', 'true')
})

test('unsent words stay with their day and their project', async ({ page }) => {
  await start(page)
  await page.goto('/app')
  const more = page.getByRole('textbox', { name: 'Add to this entry' })
  await more.fill('And one more thing')
  await page.reload()
  await expect(more).toHaveValue('And one more thing')

  await page.goto('/app/projects')
  const notes = page.locator('#proj-ai-dump-input')
  await notes.fill('Only for the first project')
  await page.locator('.proj-card').nth(1).click()
  await expect(notes).toHaveValue('')
  await page.reload()
  // The address keeps the chosen project.
  await expect(notes).toHaveValue('')
  await page.goto('/app/projects')
  await expect(notes).toHaveValue('Only for the first project')
})

test('what is typed while the editor saves is not taken for saved', async ({ page }) => {
  await start(page)
  await page.goto(`/app/editor?date=${await emptyDay(page)}`)
  await page.getByLabel('Day title').fill('A slow day')
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  await page.route('**/api/logs/', async (route) => {
    await held
    await route.continue()
  })
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await page.getByLabel('Day title').fill('A slow day, longer')
  answer()
  await expect(page.locator('.ed-status')).toHaveText('Unsaved changes')
  await page.keyboard.press('Control+s')
  await expect(page.locator('.ed-status')).toHaveText('All changes saved')
  // Nothing is left to save, so the button only goes to the article.
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.locator('.reader-display-title')).toHaveText('A slow day, longer')
})

test('a server that does not answer signs nobody out', async ({ page }) => {
  await start(page)
  await page.goto('/app/log')
  await expect(page.locator('.archive-row-card').first()).toBeVisible()
  await page.route('**/api/auth/me/', (route) => route.fulfill({ status: 502, body: '' }))
  await page.reload()
  await expect(page.locator('.archive-row-card').first()).toBeVisible()
  await page.unroute('**/api/auth/me/')
  await page.goto('/login')
  await expect(page).toHaveURL(/\/app$/)
})

test('a tap on the chart shows a day, the second one opens it', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'a mouse shows the day without a click')
  await start(page)
  await page.goto('/app/log')
  const chart = page.locator('.score-chart svg')
  await chart.tap()
  await expect(page.locator('.score-chart__tip')).toBeVisible()
  await expect(page).toHaveURL(/\/app\/log$/)
  await chart.tap()
  await expect(page).toHaveURL(/\/app\/articles\/\d+$/)
})

test('publishing plays in the sheet, and a failure gives the notes back', async ({ page }) => {
  await start(page)
  await page.goto('/app/projects')
  const notes = page.locator('#proj-ai-dump-input')
  const sheet = page.locator('.proj-composer-card')
  const publish = page.getByRole('button', { name: 'Structure & publish' })
  const pill = page.locator('.update-island .dump-island__label')

  await page.route('**/changelogs/', (route) => route.fulfill({ status: 500, json: { detail: 'Not now' } }))
  await notes.fill('Fixed the quiet door')
  await publish.click()
  await expect(pill.filter({ hasText: 'That didn’t work' })).toBeVisible()
  await expect(page.locator('.update-island')).toHaveCount(0)
  await expect(notes).toHaveValue('Fixed the quiet door')
  await expect(publish).toBeEnabled()

  await page.unroute('**/changelogs/')
  await notes.fill(Array.from({ length: 24 }, (_, n) => `Fixed the quiet door ${n + 1}`).join('\n'))
  await publish.click()
  await expect(pill.filter({ hasText: 'Published' })).toBeVisible()
  const card = page.locator('.changelog-card', { hasText: 'quiet door 1' })
  await expect(card).toBeVisible()
  await expect(page.locator('.update-island')).toHaveCount(0)
  await expect(notes).toHaveValue('')
  await expect(card.locator('[style]:not([style=""])')).toHaveCount(0)
  await expect(sheet).not.toHaveAttribute('style', /./)
  // The feed made room for the update, and the page did not run away after the older ones.
  await expect(sheet).toBeInViewport({ ratio: 0.9 })
  await expect(card.getByRole('heading')).toBeInViewport()
  await expect(sheet).not.toHaveAttribute('inert')
  await page.reload()
  await expect(notes).toHaveValue('')
})

test('a long update is folded, and commits come one at a time', async ({ page, isMobile }) => {
  await start(page)
  const long = Array.from({ length: 16 }, (_, n) => `- ADDED: Change number ${n + 1}`).join('\n')
  await page.evaluate(async (content) => {
    const headers = {
      'X-CSRFToken': document.cookie.match(/csrftoken=([^;]+)/)![1],
      'Content-Type': 'application/json',
    }
    const { projects } = await (await fetch('/api/projects/')).json()
    const url = `/api/projects/${projects[0].id}/`
    await fetch(url, { method: 'PATCH', headers, body: JSON.stringify({ github_repo: 'someone/thing' }) })
    const body = JSON.stringify({ authoring_mode: 'manual', title: 'A long one', content_markdown: content })
    await fetch(`${url}changelogs/`, { method: 'POST', headers, body })
  }, long)
  const commit = (sha: string, subject: string, told_in = '') => ({
    sha: sha.repeat(40),
    subject,
    text: `${subject}\nWhy it was made`,
    told_in,
    date: '2026-12-20T10:00:00Z',
  })
  await page.route('**/api/projects/*/commits/', (route) =>
    route.fulfill({ json: { commits: [commit('a', 'Newest change'), commit('b', 'Older change', 'v1.2.0')] } }),
  )
  await page.goto('/app/projects')

  const card = page.locator('.changelog-card', { hasText: 'A long one' })
  const height = async () => Math.round((await card.boundingBox())!.height)
  await expect(card.getByRole('button', { name: 'Show the whole update' })).toBeVisible()
  const folded = await height()
  await card.getByRole('heading', { name: 'A long one' }).click()
  await expect.poll(height).toBeGreaterThan(folded + 100)
  // Turned around halfway and back, it still ends up whole and without leftovers.
  await card.getByRole('button', { name: 'Show less' }).click()
  await card.getByRole('button', { name: 'Show the whole update' }).click()
  await card.getByRole('button', { name: 'Show less' }).click()
  await expect.poll(height).toBe(folded)
  await expect(card.locator('[style]:not([style=""])')).toHaveCount(0)

  const notes = page.locator('#proj-ai-dump-input')
  const more = page.getByRole('button', { name: 'More for this update' })
  const role = isMobile ? 'menuitem' : 'button'
  if (isMobile) await more.click()
  await page.getByRole(role, { name: 'Last commit' }).click()
  await expect(notes).toHaveValue('- Newest change\nWhy it was made')
  if (isMobile) await more.click()
  await page.getByRole(role, { name: 'Choose a commit' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: /Newest change/ })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport()
  await dialog.getByRole('button', { name: /Older change.*already in v1\.2\.0/ }).click()
  await expect(notes).toHaveValue('- Newest change\nWhy it was made\n- Older change\nWhy it was made')
  await expect(dialog).toBeHidden()
})

test('projects are dragged into another order, and it stays', async ({ page, isMobile }) => {
  await start(page)
  await page.goto('/app/projects')
  const cards = page.locator('.proj-card')
  const names = () => page.locator('.proj-card__name').allTextContents()
  await expect(cards).toHaveCount(3)
  const [first, second, third] = await names()
  const open = page.locator('.proj-hero-card__title')
  await expect(open).toHaveText(first)

  const from = (await cards.nth(0).boundingBox())!
  const over = (await cards.nth(1).boundingBox())!
  const press = { x: from.x + 30, y: from.y + 20 }
  const end = isMobile
    ? { x: press.x + over.width, y: press.y }
    : { x: press.x, y: press.y + over.height }
  const saved = page.waitForResponse((res) => res.url().endsWith('/api/projects/order/'))
  if (isMobile) {
    // A finger has to rest first; a real one, because the browser may take the touch for scrolling.
    const client = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Array<{ x: number; y: number }>) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints: points })
    await touch('touchStart', [press])
    await expect(page.locator('[data-dragged]')).toHaveCount(1)
    for (const part of [0.3, 0.6, 1]) {
      await touch('touchMove', [{ x: press.x + (end.x - press.x) * part, y: end.y }])
    }
    await touch('touchEnd', [])
  } else {
    await page.mouse.move(press.x, press.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y, { steps: 6 })
    await expect(page.locator('[data-dragged]')).toHaveCount(1)
    await page.mouse.up()
  }
  expect((await saved).ok()).toBe(true)
  expect(await names()).toEqual([second, first, third])
  // Moving is not choosing: the same project is still open.
  await expect(open).toHaveText(first)
  await page.reload()
  await expect(cards).toHaveCount(3)
  expect(await names()).toEqual([second, first, third])

  // The same from the menu, and Escape gives an item back.
  await page.getByRole('button', { name: `Actions for ${second}` }).click()
  const moved = page.waitForResponse((res) => res.url().endsWith('/api/projects/order/'))
  await page.getByRole('menuitem', { name: isMobile ? 'Move right' : 'Move down' }).click()
  await moved
  expect(await names()).toEqual([first, second, third])
  if (isMobile) return
  await page.mouse.move(press.x, press.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 4 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator('[data-dragged]')).toHaveCount(0)
  expect(await names()).toEqual([first, second, third])
})

test('the list of projects and the chosen project scroll apart', async ({ page, isMobile }) => {
  test.skip(isMobile, 'on a phone the page has one scroll')
  await start(page)
  await page.setViewportSize({ width: 1280, height: 600 })
  await page.goto('/app/projects')
  const list = page.locator('.proj-sidebar')
  const pane = page.locator('.proj-devlog-pane')
  await page.locator('.proj-card', { hasText: 'Folio' }).click()
  const top = (box: typeof list) => box.evaluate((el) => Math.round(el.scrollTop))
  await list.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }))

  await pane.hover()
  await page.mouse.wheel(0, 120)
  await expect.poll(() => top(pane)).toBe(120)
  expect(await top(list)).toBe(0)
  await list.hover()
  await page.mouse.wheel(0, 40)
  await expect.poll(() => top(list)).toBe(40)
  expect(await top(pane)).toBe(120)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)

  await page.locator('.proj-card', { hasText: 'NMT Math Prep' }).click()
  await expect.poll(() => top(pane)).toBe(0)
})
