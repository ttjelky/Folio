import { expect, test, type Locator, type Page } from '@playwright/test'

import { emptyDay, start } from './helpers.ts'

const text = (page: Page) => page.locator('.ed-text')
/** The kinds of the blocks, in their order. */
const kinds = (page: Page) =>
  text(page).evaluate((root) =>
    [...root.children].map((node) => (node.querySelector('.ed-photo') ? 'photo' : node.tagName.toLowerCase())),
  )

async function openNew(page: Page) {
  await start(page)
  await page.goto(`/app/editor?date=${await emptyDay(page)}`)
  await text(page).click()
}

const paste = (page: Page, data: Record<string, string>, withPhoto = false) =>
  page.evaluate(
    async ([texts, photo]) => {
      const clipboardData = new DataTransfer()
      for (const [type, value] of Object.entries(texts)) clipboardData.setData(type, value)
      if (photo) {
        const canvas = document.createElement('canvas')
        canvas.width = 300
        canvas.height = 200
        const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!)))
        clipboardData.items.add(new File([blob], 'a.png', { type: 'image/png' }))
      }
      document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    },
    [data, withPhoto] as const,
  )

const savedBlocks = async (page: Page) => {
  await page.getByRole('button', { name: /^(Publish|Save)$/ }).click()
  await expect(page).toHaveURL(/\/app\/articles\/\d+$/)
  const id = page.url().split('/').pop()
  const log = await (await page.request.get(`/api/logs/${id}/`)).json()
  return (log.blocks as Array<Record<string, unknown>>).map(({ id: _, ...block }) => block)
}

async function drag(page: Page, from: Locator, to: Locator) {
  await from.hover()
  const grip = page.locator('.ed-gutter__grip')
  const a = (await grip.boundingBox())!
  const b = (await to.boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + 60, b.y + b.height - 4, { steps: 8 })
  await page.mouse.move(b.x + 62, b.y + b.height - 3)
  await expect(page.locator('.ed-drop')).toBeVisible()
  await page.mouse.up()
}

test('marks at the start of a line make headings, lists and quotes', async ({ page }) => {
  await openNew(page)
  await page.keyboard.type('## Morning\nWoke up **early** today.\n- bread\nmilk\n\nHome again.\n> Rest.')
  expect(await kinds(page)).toEqual(['h2', 'p', 'ul', 'p', 'blockquote'])
  await expect(text(page).locator('strong')).toHaveText('early')
  await expect(text(page).locator('li')).toHaveText(['bread', 'milk'])

  // Backspace at the start makes the quote plain text again.
  await page.keyboard.press('Home')
  await page.keyboard.press('Backspace')
  expect(await kinds(page)).toEqual(['h2', 'p', 'ul', 'p', 'p'])

  expect(await savedBlocks(page)).toEqual([
    { type: 'h2', text: 'Morning' },
    { type: 'paragraph', text: 'Woke up **early** today.' },
    { type: 'list', text: 'bread\nmilk', items: ['bread', 'milk'] },
    { type: 'paragraph', text: 'Home again.' },
    { type: 'paragraph', text: 'Rest.' },
  ])
})

test('the menu after "/" adds a block', async ({ page }) => {
  await openNew(page)
  await page.keyboard.type('Before\n/')
  const menu = page.getByRole('listbox', { name: 'Insert block' })
  await expect(menu.getByRole('option')).toHaveCount(7)
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('option', { selected: true })).toContainText('Heading')
  await page.keyboard.type('quo')
  await expect(menu.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(menu).toHaveCount(0)
  await page.keyboard.type('Rest.')
  expect(await kinds(page)).toEqual(['p', 'blockquote'])
  await expect(text(page).locator('blockquote')).toHaveText('Rest.')

  // Neither a date nor a closed menu opens it again.
  await page.keyboard.press('Enter')
  await page.keyboard.type('On 12/')
  await expect(menu).toHaveCount(0)
  await page.keyboard.type(' /')
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.type('h')
  await expect(menu).toHaveCount(0)
})

test('chosen words get marks and links, and Undo takes them back', async ({ page, isMobile }) => {
  test.skip(isMobile, 'chosen with a mouse')
  await openNew(page)
  await page.keyboard.type('Read the guide\nand rest')
  await text(page).locator('p').first().dblclick({ position: { x: 12, y: 12 } })
  const bubble = page.locator('.ed-bubble')
  await bubble.getByRole('button', { name: 'Bold' }).click()
  await expect(text(page).locator('strong')).toHaveText('Read')
  await expect(bubble.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true')

  await page.keyboard.press('Control+k')
  const address = page.getByLabel('Address of the link')
  await address.fill('no address')
  await address.press('Enter')
  await expect(address).toHaveAttribute('aria-invalid', 'true')
  await address.fill('example.com/a')
  await address.press('Enter')
  await expect(text(page).locator('a')).toHaveAttribute('href', 'https://example.com/a')

  await page.locator('.ed-bar').getByRole('button', { name: 'Undo' }).click()
  await expect(text(page).locator('a')).toHaveCount(0)
  await page.locator('.ed-bar').getByRole('button', { name: 'Redo' }).click()
  await expect(text(page).locator('a')).toHaveCount(1)

  // One selection over both paragraphs.
  await text(page).press('Control+a')
  await page.locator('.ed-bar').getByRole('button', { name: 'List' }).click()
  await expect(text(page).locator('li')).toHaveText(['Read the guide', 'and rest'])
  expect(await savedBlocks(page)).toEqual([
    {
      type: 'list',
      text: '**[Read](https://example.com/a)** the guide\nand rest',
      items: ['**[Read](https://example.com/a)** the guide', 'and rest'],
    },
  ])
  await expect(page.locator('.reader-bullet-list a')).toHaveAttribute('href', 'https://example.com/a')
})

test('a block is moved with its handle, its menu and the keyboard', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has buttons for it')
  await openNew(page)
  await page.keyboard.type('One\nTwo\nThree')
  const lines = text(page).locator('> *')
  await drag(page, lines.nth(0), lines.nth(2))
  await expect(lines).toHaveText(['Two', 'Three', 'One'])
  await expect(page.locator('.ed-drop')).toHaveCount(0)
  await page.keyboard.press('Alt+ArrowUp')
  await expect(lines).toHaveText(['Two', 'One', 'Three'])

  await lines.nth(2).hover()
  await page.locator('.ed-gutter__grip').click()
  await page.getByRole('menuitem', { name: 'Heading', exact: false }).first().click()
  expect(await kinds(page)).toEqual(['p', 'p', 'h2'])
  await lines.nth(0).hover()
  await page.locator('.ed-gutter__grip').click()
  await page.getByRole('menuitem', { name: 'Remove' }).click()
  await expect(lines).toHaveText(['One', 'Three'])
  await page.keyboard.press('Control+z')
  await expect(lines).toHaveText(['Two', 'One', 'Three'])
})

test('a photo has its caption and notes where they will be read', async ({ page }) => {
  await openNew(page)
  await page.keyboard.type('Before')
  await paste(page, {}, true)
  await expect(page.locator('.ed-photo img')).toBeVisible()
  await page.locator('.ed-photo img').click()
  await page.getByRole('radio', { name: 'With notes' }).click()
  await page.getByLabel('Photo caption').fill('By the river')
  await page.getByLabel('Text beside the photo').fill('What it was')
  await page.getByLabel('Note', { exact: true }).click()
  await page.keyboard.type('cold')
  await page.keyboard.press('Enter')
  await page.keyboard.type('quiet')
  await expect(page.getByLabel('Note', { exact: true })).toHaveCount(2)
  // Enter on an empty note goes on under the photo.
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('After')
  expect(await kinds(page)).toEqual(['p', 'photo', 'p'])
  const [before, photo, after] = await savedBlocks(page)
  expect([before.text, after.text]).toEqual(['Before', 'After'])
  expect(photo).toMatchObject({
    type: 'photo',
    layout: 'split',
    caption: 'By the river',
    note_intro: 'What it was',
    notes: ['cold', 'quiet'],
  })
  await expect(page.locator('.reader-photo-split__notes')).toContainText('What it was')
})

test('pasted Markdown becomes blocks, plain text stays text', async ({ page }) => {
  await openNew(page)
  await paste(page, { 'text/plain': '# Plan\n\nBe **brave**.\n\n- one\n- two\n\n> yes' })
  await expect(text(page).locator('li')).toHaveCount(2)
  expect(await kinds(page)).toEqual(['h2', 'p', 'ul', 'blockquote'])
  await text(page).press('Control+a')
  await page.keyboard.press('Delete')
  await paste(page, { 'text/plain': 'just 2 * 3 * 4 words' })
  expect(await savedBlocks(page)).toEqual([{ type: 'paragraph', text: 'just 2 * 3 * 4 words' }])
})

test('an article that is only opened and saved stays the same', async ({ page }) => {
  await start(page)
  const { logs } = await (await page.request.get('/api/logs/')).json()
  const before = (await (await page.request.get(`/api/logs/${logs[0].id}/`)).json()).blocks
  await page.goto(`/app/editor/${logs[0].id}`)
  await page.getByLabel('Day title').fill('Another title')
  const after = await savedBlocks(page)
  const essence = (blocks: Array<Record<string, unknown>>) =>
    blocks.map((b) => [
      b.type,
      b.type === 'photo' ? [b.image_url, b.caption, b.layout, b.note_intro ?? '', b.notes ?? []] : (b.items ?? b.text),
    ])
  expect(essence(after)).toEqual(essence(before))
})

test('the title, the lead and the text are one page for the cursor', async ({ page }) => {
  await start(page)
  await page.goto(`/app/editor?date=${await emptyDay(page)}`)
  await page.getByLabel('Day title').click()
  await page.keyboard.type('A day')
  await page.keyboard.press('Enter')
  await page.keyboard.type('In short')
  await page.keyboard.press('Enter')
  await page.keyboard.type('The text')
  await expect(page.getByLabel('Lead summary')).toHaveValue('In short')
  await expect(text(page)).toHaveText('The text')
  await page.keyboard.press('ArrowUp')
  await expect(page.getByLabel('Lead summary')).toBeFocused()
})

test('discarding brings back the saved article', async ({ page }) => {
  await start(page)
  const { logs } = await (await page.request.get('/api/logs/')).json()
  await page.goto(`/app/editor/${logs[0].id}`)
  await text(page).locator('> p').first().click()
  await page.keyboard.type('UNWANTED')
  await expect(page.locator('.ed-status')).toHaveText('Unsaved changes')
  await page.locator('.reader-topbar').getByRole('button', { name: 'More actions for this entry' }).click()
  await page.getByRole('menuitem', { name: 'Discard changes' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click()
  await expect(page.locator('.ed-status')).toHaveText('All changes saved')
  await expect(text(page)).not.toContainText('UNWANTED')
})

test('on a phone the tools take the place of the navigation while writing', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'a desktop has them under the text')
  await openNew(page)
  await page.keyboard.type('One\nTwo')
  const tools = page.getByRole('toolbar', { name: 'Formatting' })
  await expect(page.locator('.ws-mobile-nav')).toBeHidden()
  await tools.getByRole('button', { name: 'Heading', exact: true }).tap()
  expect(await kinds(page)).toEqual(['p', 'h2'])
  await tools.getByRole('button', { name: 'Move up' }).tap()
  await expect(text(page).locator('> *')).toHaveText(['Two', 'One'])
  await expect(text(page)).toBeFocused()
  await page.getByLabel('Day title').tap()
  await expect(tools).toBeHidden()
  await expect(page.locator('.ws-mobile-nav')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('the AI arranges the text and finds items, and both can be undone', async ({ page }) => {
  await openNew(page)
  await page.keyboard.type('coffee then work')
  await paste(page, {}, true)
  await expect(page.locator('.ed-photo')).toHaveCount(1)
  await page.route('**/api/logs/polish/', (route) =>
    route.fulfill({
      json: {
        day_title: 'Coffee and work',
        lead_subtitle: 'A calm start.',
        article_blocks: [
          { id: 'a', type: 'h2', text: 'Morning' },
          { id: 'b', type: 'paragraph', text: 'Coffee, then **work**.' },
        ],
      },
    }),
  )
  await page.getByRole('button', { name: 'Polish with AI' }).click()
  await expect(page.getByLabel('Day title')).toHaveValue('Coffee and work')
  expect(await kinds(page)).toEqual(['h2', 'p', 'photo'])
  await expect(text(page).locator('strong')).toHaveText('work')
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(text(page)).toContainText('coffee then work')
  await expect(page.getByLabel('Day title')).toHaveValue('')
  expect(await kinds(page)).toEqual(['p', 'photo'])

  await page.route('**/api/logs/extract-items/', (route) =>
    route.fulfill({
      json: {
        notice: '',
        items: [
          { title: 'Worked', effort: 3, duration_mins: 60, pillar_id: null, pillar_name: 'General', pillar_theme: 'eng', pillar_weight: 1, project_id: null, project_name: null },
        ],
      },
    }),
  )
  await page.getByRole('button', { name: 'Find items in my text' }).click()
  await expect(page.locator('.ed-item')).toHaveCount(1)
  await page.getByRole('button', { name: 'Edit Worked' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Remove Worked' }).click()
  await expect(page.locator('.ed-item')).toHaveCount(0)
})
