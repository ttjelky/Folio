/**
 * An article that is being written is kept in this browser, so a closed tab loses nothing. It may hold
 * photos, which are too large for localStorage, so it lies in IndexedDB.
 */
const DATABASE = 'folio-drafts'
const STORE = 'articles'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function inStore(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest): Promise<unknown> {
  const database = await open()
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode)
      const request = work(transaction.objectStore(STORE))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onerror = transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    database.close()
  }
}

const keyFor = (userId: number, date: string) => `${userId}:${date}`

/** Undefined when there is none, or when a private window refuses to keep anything. */
export async function loadArticleDraft<T>(userId: number, date: string): Promise<T | undefined> {
  try {
    return (await inStore('readonly', (store) => store.get(keyFor(userId, date)))) as T | undefined
  } catch {
    return undefined
  }
}

/** False when it could not be kept. */
export async function saveArticleDraft(userId: number, date: string, draft: object | null): Promise<boolean> {
  try {
    await inStore('readwrite', (store) =>
      draft ? store.put(draft, keyFor(userId, date)) : store.delete(keyFor(userId, date)),
    )
    return true
  } catch {
    return false
  }
}

export async function forgetArticleDrafts(userId: number) {
  try {
    await inStore('readwrite', (store) => store.delete(IDBKeyRange.bound(`${userId}:`, `${userId}:\uffff`)))
  } catch {
    // Storage that cannot be opened holds nothing.
  }
}
