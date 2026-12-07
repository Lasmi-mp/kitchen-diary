import { lazy, Suspense, useCallback, useState } from 'react'
import { useLang } from './i18n'
import { useRoute } from './router/hash'
import { Shell } from './shell/Shell'
import { FileDrop } from './shell/FileDrop'
import { useShortcuts } from './shell/useShortcuts'
import { UpdatePrompt } from './pwa/UpdatePrompt'
import { ListScreen } from './screens/ListScreen'
import { RecipeScreen } from './screens/RecipeScreen'
import { EditorScreen } from './screens/EditorScreen'
import { CategoriesScreen } from './screens/CategoriesScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { ProductsScreen } from './screens/ProductsScreen'
import { SharedScreen } from './screens/SharedScreen'
import { TrashScreen } from './screens/TrashScreen'
import { FridgeScreen } from './screens/FridgeScreen'

// The file format code (zip, validation) is needed only here: it loads when the screen opens.
const ImportScreen = lazy(() => import('./screens/ImportScreen').then((m) => ({ default: m.ImportScreen })))

export default function App() {
  useLang()
  const route = useRoute()
  useShortcuts(route)
  // A recipe file dropped while the import screen is already open must start it afresh.
  const [importRound, setImportRound] = useState(0)
  const onRecipeFile = useCallback(() => setImportRound((n) => n + 1), [])
  return (
    <>
      <Shell route={route}>
        {route.name === 'list' && <ListScreen query={route.query ?? ''} />}
        {route.name === 'recipe' && <RecipeScreen key={route.id} id={route.id} />}
        {route.name === 'edit' && <EditorScreen key={route.id} id={route.id} />}
        {route.name === 'new' && <EditorScreen />}
        {route.name === 'categories' && <CategoriesScreen />}
        {route.name === 'products' && <ProductsScreen />}
        {route.name === 'settings' && <SettingsScreen />}
        {route.name === 'trash' && <TrashScreen />}
        {route.name === 'fridge' && <FridgeScreen />}
        {route.name === 'shared' && <SharedScreen id={route.id} />}
        {route.name === 'import' && (
          <Suspense fallback={<div aria-busy="true" />}>
            <ImportScreen key={importRound} />
          </Suspense>
        )}
      </Shell>
      <FileDrop onRecipeFile={onRecipeFile} />
      <UpdatePrompt />
    </>
  )
}
