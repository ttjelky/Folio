/**
 * A card that grows out of a row covers the edge of its list, but the corners of the card are
 * softer, so the corners of the list would peek out from under them. While the card is open, such
 * corners take the curve of the card (`data-tuck` in index.css); the rest of the list stays.
 */
const LISTS = '.settings-list'
/** Not farther from the corner of the card than its curve goes. */
const REACH = 80
const SLACK = 2

export function tuckUnder(card: DOMRect) {
  for (const list of document.querySelectorAll<HTMLElement>(LISTS)) {
    const rect = list.getBoundingClientRect()
    const corners = (['top', 'bottom'] as const).flatMap((y) =>
      (['left', 'right'] as const)
        .filter((x) => {
          const down = y === 'top' ? rect.top - card.top : card.bottom - rect.bottom
          const across = x === 'left' ? rect.left - card.left : card.right - rect.right
          return [down, across].every((inside) => inside >= -SLACK && inside < REACH)
        })
        .map((x) => `${y}-${x}`),
    )
    if (corners.length > 0) list.dataset.tuck = corners.join(' ')
    else delete list.dataset.tuck
  }
}

export function untuck() {
  for (const list of document.querySelectorAll<HTMLElement>(`${LISTS}[data-tuck]`)) {
    delete list.dataset.tuck
  }
}
