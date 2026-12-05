import { localStoreContract } from './local-contract'
import { createMemoryLocal } from './memory-local'

localStoreContract('memory', async () => {
  const store = createMemoryLocal()
  return {
    store,
    appPut: async (r) => store.appPut(r),
    appPutDraft: async (id) => store.appPutDraft(id),
    dispose: async () => {},
  }
})
