import { expect, test, type Page } from '@playwright/test'

import { emptyDay, start } from './helpers.ts'

type Said = [text: string, final?: boolean]

/** A browser that hears what the test says. `hear` gets all results of this recognition, as in Chrome. */
async function fakeSpeech(page: Page) {
  await page.addInitScript(() => {
    class FakeSpeech {
      onresult: ((e: unknown) => void) | null = null
      onend: (() => void) | null = null
      onspeechstart: (() => void) | null = null
      start() {
        Object.assign(window, { speech: this, starts: ((window as never)['starts'] ?? 0) + 1 })
      }
      stop() {
        setTimeout(() => this.onend?.(), 50)
      }
      abort() {}
    }
    Object.assign(window, { webkitSpeechRecognition: FakeSpeech, SpeechRecognition: FakeSpeech })
  })
}

const hear = (page: Page, ...said: Said[]) =>
  page.evaluate((all) => {
    const results = all.map(([transcript, isFinal = false]) => Object.assign([{ transcript }], { isFinal }))
    ;(window as never as { speech: { onresult: (e: unknown) => void } }).speech.onresult({ results })
  }, said)

const pause = (page: Page) =>
  page.evaluate(() => (window as never as { speech: { onend: () => void } }).speech.onend())

test('spoken words appear while they are said, at the cursor', async ({ page }) => {
  await fakeSpeech(page)
  await start(page)
  await page.clock.install()
  await page.goto(`/app?date=${await emptyDay(page)}`)
  const field = page.getByLabel('Evening brain-dump')
  await page.getByRole('button', { name: 'Dictate' }).click()
  await expect(field).toHaveAttribute('placeholder', /listening/)
  // A slow machine must not make a pause between the words: that would put a full stop there.
  await page.clock.pauseAt(Date.now() + 1000)

  await hear(page, ['shipped'])
  await expect(field).toHaveValue('Shipped')
  await expect(page.locator('.spoken-layer .is-open')).toHaveText(['Shipped'])
  await hear(page, ['shipped the locking page'])
  await expect(field).toHaveValue('Shipped the locking page')
  // The browser has heard it better now.
  await hear(page, ['shipped the login page', true])
  await expect(field).toHaveValue('Shipped the login page')
  await expect(page.locator('.spoken-layer .is-open')).toHaveCount(0)
  await hear(page, ['shipped the login page', true], [' and'])
  await expect(field).toHaveValue('Shipped the login page and')
  await expect(page.locator('.spoken-layer')).toHaveText(/^Shipped the login page and/)

  // After a pause the browser stops, and dictation goes on by itself.
  await pause(page)
  await hear(page, ['ran five km', true])
  await expect(field).toHaveValue('Shipped the login page and ran five km')

  // Typed in between: the words that are being said go on after it.
  await hear(page, ['ran five km', true], ['then'])
  await field.press('End')
  await field.pressSequentially('.')
  await hear(page, ['ran five km', true], ['then I rested'])
  // Words wait until the typing is over, which is sooner than a pause.
  await page.clock.runFor(750)
  await expect(field).toHaveValue('Shipped the login page and ran five km then. I rested')

  // The cursor in the middle: the words go there.
  await field.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(11, 11))
  await hear(page, ['ran five km', true], ['then I rested', true], ['new'])
  await expect(field).toHaveValue('Shipped the new login page and ran five km then. I rested')

  await page.clock.resume()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Dictate' })).toBeVisible()
  await expect(page.locator('.spoken-layer')).toBeHidden()
  await expect(field).not.toHaveClass(/is-spoken/)
  await page.reload()
  await expect(field).toHaveValue('Shipped the new login page and ran five km then. I rested')
})

test('dictated words get punctuation at a pause, and never other words', async ({ page }) => {
  await fakeSpeech(page)
  await start(page)
  const day = await emptyDay(page)
  await page.goto(`/app?date=${day}`)
  const field = page.getByLabel('Evening brain-dump')
  const asked: { words: string; before: string }[] = []
  const answers = ['Доробив сторінку, яка гальмувала.', 'Сторінку доробив!', 'Потім пробіг п’ять км — будь-який темп.']
  await page.route('**/api/logs/punctuate/', (route) => {
    asked.push(route.request().postDataJSON())
    return route.fulfill({ json: { text: answers[asked.length - 1] ?? '', has_ai: true } })
  })
  await page.getByRole('button', { name: 'Dictate' }).click()
  await hear(page, ['доробив сторінку яка гальмувала', true])
  await expect(field).toHaveValue('Доробив сторінку, яка гальмувала.')
  await expect(page.locator('.spoken-layer')).toHaveText(/^Доробив сторінку, яка гальмувала\./)

  // The browser starts anew, and the next sentence begins with a capital at once.
  await pause(page)
  await hear(page, ['потім'])
  await expect(field).toHaveValue('Доробив сторінку, яка гальмувала. Потім')
  // An answer with other words is not taken; the rules mark the pause instead.
  await hear(page, ['потім пробіг', true])
  await expect(field).toHaveValue('Доробив сторінку, яка гальмувала. Потім пробіг.')

  // A full stop at a pause goes away when the sentence goes on.
  // The last words get theirs after the end, also when the cursor is elsewhere by then.
  await hear(page, ['потім пробіг п’ять км будь який темп', true])
  await page.keyboard.press('Escape')
  await field.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(3, 3))
  const all = 'Доробив сторінку, яка гальмувала. Потім пробіг п’ять км — будь який темп.'
  await expect(field).toHaveValue(all)
  // Only the last sentence is asked about again.
  expect(asked[2].words).toBe('потім пробіг п’ять км будь який темп')
  expect(asked[2].before).toContain('гальмувала.')
  expect(await field.evaluate((node: HTMLTextAreaElement) => node.selectionStart)).toBe(3)
  await page.reload()
  await expect(field).toHaveValue(all)
})

test('without the AI a few rules put the punctuation', async ({ page }) => {
  await fakeSpeech(page)
  await start(page)
  await page.goto(`/app?date=${await emptyDay(page)}`)
  const field = page.getByLabel('Evening brain-dump')
  await page.getByRole('button', { name: 'Dictate' }).click()
  await hear(page, ['зрозумів що треба спати але', true])
  await expect(field).toHaveValue('Зрозумів, що треба спати, але')
  await hear(page, ['зрозумів що треба спати але', true], ['не ліг', true])
  await expect(field).toHaveValue('Зрозумів, що треба спати, але не ліг.')
  await hear(page, ['зрозумів що треба спати але', true], ['не ліг', true], ['ранок', true])
  await expect(field).toHaveValue('Зрозумів, що треба спати, але не ліг. Ранок.')
})

test('sending while speaking takes the last word along and nothing after it', async ({ page }) => {
  await fakeSpeech(page)
  await start(page)
  await page.goto(`/app?date=${await emptyDay(page)}`)
  await page.getByRole('button', { name: 'Dictate' }).click()
  await hear(page, ['ran five'])
  await hear(page, ['ran five km'])
  const sent = page.waitForRequest('**/api/logs/parse/')
  await page.getByRole('button', { name: 'Turn into an article' }).click()
  expect((await sent).postDataJSON().raw_brain_dump).toBe('Ran five km')
  await expect(page.getByRole('textbox', { name: 'Add to this entry' })).toHaveValue('')
})

test('the AI can be stopped, and the text comes back', async ({ page }) => {
  await start(page)
  const day = await emptyDay(page)
  await page.goto(`/app?date=${day}`)
  const field = page.getByLabel('Evening brain-dump')
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let answered = 0
  await page.route('**/api/logs/parse/', async (route) => {
    await held
    // The browser has given up on it already; the server gets it all the same.
    const { status } = await page.evaluate(
      async ([body]) => {
        const token = document.cookie.match(/csrftoken=([^;]+)/)![1]
        const headers = { 'X-CSRFToken': token, 'Content-Type': 'application/json', 'X-Late': '1' }
        return { status: (await fetch('/api/logs/parse/?late', { method: 'POST', headers, body })).status }
      },
      [route.request().postData()!],
    )
    answered = status
    await route.abort().catch(() => {})
  })
  await field.fill('Ran 5km.')
  await field.press('Control+Enter')
  const stop = page.getByRole('button', { name: 'Stop', exact: true })
  await stop.last().click()
  await expect(field).toBeEditable()
  await expect(field).toHaveValue('Ran 5km.')
  await expect(page.locator('.dump-island')).toHaveCount(0)
  await expect(page.locator('.toast')).toHaveCount(0)
  release()
  await expect.poll(() => answered).toBe(409)
  const { log } = await page.evaluate(async (date) => (await fetch(`/api/logs/by-date/${date}/`)).json(), day)
  expect(log).toBeNull()
})

test('a failure can be tried again from its message', async ({ page }) => {
  await start(page)
  await page.goto(`/app?date=${await emptyDay(page)}`)
  await page.route('**/api/logs/parse/', (route) => route.fulfill({ status: 500, json: { detail: 'Busy' } }))
  await page.getByLabel('Evening brain-dump').fill('Ran 5km.')
  await page.getByRole('button', { name: 'Turn into an article' }).click()
  const again = page.getByRole('button', { name: 'Try again' })
  await expect(again).toBeVisible()
  await page.unroute('**/api/logs/parse/')
  await again.click()
  await expect(page.locator('.today-card .today-list__row')).toHaveCount(1)
})

test('a deleted day, update and project come back', async ({ page }) => {
  await start(page)
  await page.goto('/app/log')
  const rows = page.locator('.archive-row-card')
  await expect(rows.first()).toBeVisible()
  const count = await rows.count()
  await rows.first().getByRole('button', { name: /^Actions/ }).click()
  await page.getByRole('menuitem', { name: 'Delete entry' }).click()
  await page.getByRole('button', { name: 'Delete entry' }).click()
  await expect(rows).toHaveCount(count - 1)
  const undo = page.getByRole('button', { name: 'Undo' })
  await undo.click()
  await expect(rows).toHaveCount(count)

  await page.goto('/app/projects')
  const updates = page.locator('.changelog-card')
  await expect(updates.first()).toBeVisible()
  const published = await updates.count()
  const updateMenu = updates.first().getByRole('button', { name: /^Actions/ })
  // Scrolling closes a menu, so the page has to stand still first.
  await updateMenu.hover()
  await page.waitForTimeout(300)
  await updateMenu.click()
  await page.getByRole('menuitem', { name: 'Delete update' }).click()
  await expect(updates).toHaveCount(published - 1)
  await undo.click()
  await expect(updates).toHaveCount(published)

  const cards = page.locator('.proj-card')
  const projects = await cards.count()
  await page.locator('.proj-card-wrap').first().getByRole('button', { name: /^Actions/ }).click()
  await page.getByRole('menuitem', { name: 'Delete project' }).click()
  await page.getByRole('button', { name: 'Delete project' }).click()
  await expect(cards).toHaveCount(projects - 1)
  await undo.last().click()
  await expect(cards).toHaveCount(projects)
  await expect(updates).toHaveCount(published)
})

test('typing anywhere writes into the field, and a kept note can be changed', async ({ page, isMobile }) => {
  await start(page)
  await page.goto(`/app?date=${await emptyDay(page)}`)
  const field = page.getByLabel('Evening brain-dump')
  await field.fill('Ran')
  await field.blur()
  await page.keyboard.type(' 5km', { delay: 5 })
  await expect(field).toHaveValue(isMobile ? /5km$/ : /^Ran ?5km$/)

  await field.fill('Ran 5km')
  await field.press('Control+s')
  const note = page.locator('.day-notes li')
  await note.getByRole('button', { name: 'Ran 5km' }).click()
  const edit = page.getByRole('textbox', { name: /^Change the note/ })
  await edit.fill('Ran 6km')
  await edit.press('Escape')
  await expect(note).toContainText('Ran 5km')
  await note.getByRole('button', { name: 'Ran 5km' }).click()
  await edit.fill('Ran 7km')
  await edit.press('Enter')
  await expect(note).toContainText('Ran 7km')
  await expect(edit).toHaveCount(0)
  await page.reload()
  await expect(note).toContainText('Ran 7km')
})

test('unsaved text of an article survives a closed tab, with its pasted photo', async ({ page }) => {
  await start(page)
  const url = `/app/editor?date=${await emptyDay(page)}`
  await page.goto(url)
  await page.getByLabel('Day title').fill('Not saved')
  await page.locator('.ed-text').click()
  await page.keyboard.type('First words.')
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 40
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!)))
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([blob], 'a.png', { type: 'image/png' }))
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('.ed-photo')).toHaveCount(1)
  await page.waitForTimeout(700)
  await page.goto('about:blank')
  await page.goto(url)
  await expect(page.getByText('Your unsaved changes are back.')).toBeVisible()
  await expect(page.getByLabel('Day title')).toHaveValue('Not saved')
  await expect(page.locator('.ed-photo img')).toHaveAttribute('src', /^data:image/)
  await page.getByRole('button', { name: 'Discard' }).click()
  await expect(page.getByLabel('Day title')).toHaveValue('')
  await page.reload()
  await expect(page.locator('.ed-text')).toHaveText('')
  await expect(page.getByText('Your unsaved changes are back.')).toHaveCount(0)
})
