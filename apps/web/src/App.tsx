import { I18nProvider } from '@/components/I18nProvider'
import { AdminPage } from '@/pages/AdminPage'
import { BoardPage } from '@/pages/BoardPage'

const isAdmin = window.location.pathname.replace(/\/+$/, '') === '/admin'

export default function App() {
    return <I18nProvider>{isAdmin ? <AdminPage /> : <BoardPage />}</I18nProvider>
}
