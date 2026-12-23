// What the panel keeps on this machine: the draft in localStorage, history and glossary in IndexedDB.
import type { ReviewSuccess } from '../protocol'
import type { GlossaryEntry } from './glossary-entries'

export type HistoryEntry = { id: string; createdAt: number; draft: string; result: ReviewSuccess }

type Entry = { id: string }

export type Collection<T extends Entry> = {
  /** Highest rank first. */
  list(): Promise<T[]>
  /** Adds or replaces, then drops the lowest ranked past the cap. */
  put(entry: T): Promise<void>
  delete(id: string): Promise<void>
  clear(): Promise<void>
}

const DATABASE = 'prompt-coach'
const DATABASE_VERSION = 1
const COLLECTIONS = ['history', 'glossary'] as const
type CollectionName = (typeof COLLECTIONS)[number]

function settle<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

let connection: Promise<IDBDatabase> | null = null
function database(): Promise<IDBDatabase> {
  if (!connection) {
    const request = indexedDB.open(DATABASE, DATABASE_VERSION)
    request.onupgradeneeded = () => {
      for (const name of COLLECTIONS) {
        if (!request.result.objectStoreNames.contains(name)) {
          request.result.createObjectStore(name, { keyPath: 'id' })
        }
      }
    }
    connection = settle(request)
    // A failed open is retried by the next call instead of being remembered.
    connection.catch(() => {
      connection = null
    })
  }
  return connection
}

function collection<T extends Entry>(
  name: CollectionName,
  cap: number,
  rank: (entry: T) => number
): Collection<T> {
  const open = async (mode: IDBTransactionMode): Promise<IDBObjectStore> =>
    (await database()).transaction(name, mode).objectStore(name)
  const list = async (): Promise<T[]> => {
    const entries = (await settle((await open('readonly')).getAll())) as T[]
    return entries.sort((a, b) => rank(b) - rank(a))
  }
  return {
    list,
    async put(entry) {
      await settle((await open('readwrite')).put(entry))
      for (const old of (await list()).slice(cap)) {
        await settle((await open('readwrite')).delete(old.id))
      }
    },
    async delete(id) {
      await settle((await open('readwrite')).delete(id))
    },
    async clear() {
      await settle((await open('readwrite')).clear())
    }
  }
}

export const HISTORY_CAP = 200

export const history = collection<HistoryEntry>('history', HISTORY_CAP, (entry) => entry.createdAt)
export const glossary = collection<GlossaryEntry>(
  'glossary',
  500,
  // Pinned entries outrank every other, whatever their age.
  (entry) => entry.lastSeenAt + (entry.pinned ? Number.MAX_SAFE_INTEGER / 2 : 0)
)

function textSlot(key: string): { read(): string; write(value: string): boolean } {
  return {
    read() {
      try {
        return localStorage.getItem(key) ?? ''
      } catch {
        return ''
      }
    },
    write(value) {
      try {
        localStorage.setItem(key, value)
        return true
      } catch {
        return false
      }
    }
  }
}

export const draftSlot = textSlot('prompt-coach.draft')
export const copyModeSlot = textSlot('prompt-coach.copy-mode')

/** The review on screen, with the person's edits to it, for a panel page that gets reloaded. */
export type LastResult = { result: ReviewSuccess; edited: string }
const lastResultText = textSlot('prompt-coach.last-result')
export const lastResultSlot = {
  read(): LastResult | null {
    try {
      const value = JSON.parse(lastResultText.read()) as LastResult | null
      return value?.result?.review && typeof value.edited === 'string' ? value : null
    } catch {
      return null
    }
  },
  write(value: LastResult): boolean {
    return lastResultText.write(JSON.stringify(value))
  }
}
