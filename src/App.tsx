import { useLang } from './i18n'
import { useRoute } from './router/hash'
import { Shell } from './shell/Shell'
import { UpdatePrompt } from './pwa/UpdatePrompt'
import { ListScreen } from './screens/ListScreen'
import { RecipeScreen } from './screens/RecipeScreen'
import { EditorScreen } from './screens/EditorScreen'
import { CategoriesScreen } from './screens/CategoriesScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { SharedScreen } from './screens/SharedScreen'
import { TrashScreen } from './screens/TrashScreen'
import { FridgeScreen } from './screens/FridgeScreen'
import { ImportScreen } from './screens/ImportScreen'

export default function App() {
  useLang()
  const route = useRoute()
  return (
    <>
      <Shell route={route}>
        {route.name === 'list' && <ListScreen query={route.query ?? ''} />}
        {route.name === 'recipe' && <RecipeScreen key={route.id} id={route.id} />}
        {route.name === 'edit' && <EditorScreen key={route.id} id={route.id} />}
        {route.name === 'new' && <EditorScreen />}
        {route.name === 'categories' && <CategoriesScreen />}
        {route.name === 'settings' && <SettingsScreen />}
        {route.name === 'trash' && <TrashScreen />}
        {route.name === 'fridge' && <FridgeScreen />}
        {route.name === 'shared' && <SharedScreen id={route.id} />}
        {route.name === 'import' && <ImportScreen />}
      </Shell>
      <UpdatePrompt />
    </>
  )
}
