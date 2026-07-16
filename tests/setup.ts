import '@testing-library/jest-dom/vitest'

// Node ≥22 injects an experimental `localStorage` global that is non-functional without a
// --localstorage-file flag (and shadows jsdom's). Replace it with a deterministic in-memory
// implementation so bridge code using bare `localStorage` behaves like in a real browser.
function makeMemoryStorage(): Storage {
  let store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear: () => {
      store = new Map()
    },
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value))
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
    key: (index: number) => [...store.keys()][index] ?? null,
  }
}

const memoryStorage = makeMemoryStorage()
Object.defineProperty(globalThis, 'localStorage', {
  value: memoryStorage,
  configurable: true,
  writable: true,
})
if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'localStorage', {
    value: memoryStorage,
    configurable: true,
    writable: true,
  })
}
