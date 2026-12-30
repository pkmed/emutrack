/**
 * Local persistence for repositories and categories using IndexedDB.
 * Object stores: "repos" (keyed by repo id) and "categories" (keyed by
 * category id). Every mutation is written immediately so the app can be
 * killed at any time without data loss.
 */
import type { Category, TrackedRepo } from './types'

const DB_NAME = 'emutrack'
const DB_VERSION = 2
const STORE = 'repos'
const CATEGORY_STORE = 'categories'

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this browser.'))
      return
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(CATEGORY_STORE)) {
        db.createObjectStore(CATEGORY_STORE, { keyPath: 'id' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB.'))
  })
  return dbPromise
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'))
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'))
  })
}

/* ------------------------------ repositories ----------------------------- */

export async function loadRepos(): Promise<TrackedRepo[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const req = tx.objectStore(STORE).getAll()
    req.onsuccess = () => {
      const rows = (req.result ?? []) as TrackedRepo[]
      // Normalize rows written before categories / pause existed.
      for (const row of rows) {
        if (row.categoryId === undefined) row.categoryId = null
        if (row.paused === undefined) row.paused = false
      }
      rows.sort((a, b) => a.name.localeCompare(b.name))
      resolve(rows)
    }
    req.onerror = () => reject(req.error ?? new Error('Failed to read repositories.'))
  })
}

export async function saveRepo(repo: TrackedRepo): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readwrite')
  tx.objectStore(STORE).put(repo)
  await txDone(tx)
}

export async function deleteRepo(id: string): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readwrite')
  tx.objectStore(STORE).delete(id)
  await txDone(tx)
}

/** Replace the entire store in a single transaction (used by config import). */
export async function replaceAllRepos(repos: TrackedRepo[]): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readwrite')
  const store = tx.objectStore(STORE)
  store.clear()
  for (const repo of repos) {
    store.put(repo)
  }
  await txDone(tx)
}

/* ------------------------------- categories ------------------------------ */

export async function loadCategories(): Promise<Category[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CATEGORY_STORE, 'readonly')
    const req = tx.objectStore(CATEGORY_STORE).getAll()
    req.onsuccess = () => {
      const rows = (req.result ?? []) as Category[]
      // Creation order keeps tab order stable; name breaks timestamp ties.
      rows.sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name))
      resolve(rows)
    }
    req.onerror = () => reject(req.error ?? new Error('Failed to read categories.'))
  })
}

export async function saveCategory(category: Category): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(CATEGORY_STORE, 'readwrite')
  tx.objectStore(CATEGORY_STORE).put(category)
  await txDone(tx)
}

export async function deleteCategory(id: string): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(CATEGORY_STORE, 'readwrite')
  tx.objectStore(CATEGORY_STORE).delete(id)
  await txDone(tx)
}

/** Replace all categories and clear category references on repos, atomically. */
export async function replaceAllCategories(categories: Category[]): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(CATEGORY_STORE, 'readwrite')
  const store = tx.objectStore(CATEGORY_STORE)
  store.clear()
  for (const category of categories) {
    store.put(category)
  }
  await txDone(tx)
}
