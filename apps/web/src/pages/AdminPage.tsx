import { useState, type FormEvent } from 'react'
import { AdsTab } from '@/components/admin/AdsTab'
import { PaymentsTab } from '@/components/admin/PaymentsTab'
import { LanguageSwitcher } from '@/components/LanguageSwitcher'
import { Panel } from '@/components/kit/Panel'
import { ApiError } from '@/lib/api'
import { describeError } from '@/lib/i18n'
import { isMockApi, useAdmin } from '@/hooks/use-api'
import { useI18n } from '@/hooks/use-i18n'

const TABS = ['ads', 'payments'] as const
type Tab = (typeof TABS)[number]

/** /admin: sign in with the server's ADMIN_TOKEN as the password, then manage ads and see payments. */
export function AdminPage() {
    const { t } = useI18n()
    const { admin, signIn, signOut, signedOut } = useAdmin()
    const [tab, setTab] = useState<Tab>('ads')
    const [signOutError, setSignOutError] = useState<string | null>(null)
    // Say so if the server did not hear it: the session would still be open.
    const leave = () => {
        setSignOutError(null)
        signOut().catch(() => setSignOutError(t.admin.signOutFailed))
    }

    return (
        <div className="ui flex h-svh w-full flex-col overflow-hidden text-left">
            <header className="flex h-[60px] shrink-0 items-center gap-6 border-b border-black px-4 md:px-6">
                <a href="/" className="ui-pixel shrink-0 text-[26px] leading-none text-black no-underline" aria-label="Ad board">
                    AD/BOARD
                </a>
                {admin && (
                    <nav role="tablist" className="flex items-center gap-4" aria-label={t.admin.title}>
                        {TABS.map((id) => (
                            <button
                                key={id}
                                type="button"
                                role="tab"
                                aria-selected={tab === id}
                                className="ui-link"
                                onClick={() => setTab(id)}
                            >
                                {id === 'ads' ? t.admin.tabAds : t.admin.tabPayments}
                            </button>
                        ))}
                    </nav>
                )}
                <div className="ml-auto flex items-center gap-4">
                    <LanguageSwitcher />
                    <a href="/" className="ui-btn ui-btn-primary min-h-[40px] px-4">
                        {t.admin.openBoard}
                    </a>
                </div>
            </header>

            <main className="min-h-0 flex-1 overflow-auto">
                {admin ? (
                    <div className="mx-auto w-full max-w-[1040px] px-4 py-6 md:px-6">
                        <h1 className="mb-5 text-[28px] leading-tight font-medium tracking-[-0.02em]">
                            {t.admin.title} — {tab === 'ads' ? t.admin.tabAds : t.admin.tabPayments}
                        </h1>
                        <div role="tabpanel">
                            {tab === 'ads' ? (
                                <AdsTab admin={admin} onDenied={signedOut} />
                            ) : (
                                <PaymentsTab admin={admin} onDenied={signedOut} />
                            )}
                        </div>
                    </div>
                ) : (
                    <SignIn onSignIn={signIn} />
                )}
            </main>

            <footer className="ui-band flex h-10 shrink-0 items-center gap-4 px-4 md:px-6">
                {admin && (
                    <button type="button" className="ui-link" onClick={leave}>
                        {t.admin.signOut}
                    </button>
                )}
                {signOutError && <span className="ui-error">{signOutError}</span>}
                {isMockApi && (
                    <span className="ui-tag ml-auto" data-tone="ink" title={t.admin.demoNote}>
                        {t.demo}
                    </span>
                )}
            </footer>
        </div>
    )
}

function SignIn({ onSignIn }: { readonly onSignIn: (password: string, code?: string) => Promise<void> }) {
    const { t } = useI18n()
    const [password, setPassword] = useState('')
    /** null until the server asks for one. */
    const [code, setCode] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)

    const ready = password !== '' && (code === null || code.length === 6)

    const submit = async (e: FormEvent) => {
        e.preventDefault()
        if (!ready) return
        setBusy(true)
        setError(null)
        try {
            await onSignIn(password, code ?? undefined)
        } catch (err) {
            if (err instanceof ApiError && err.code === 'ADMIN_CODE_NEEDED') {
                setCode('')
                return
            }
            if (err instanceof ApiError && err.code === 'ADMIN_CODE_WRONG') setCode('')
            setError(describeError(t, err, t.admin.loadFailed))
        } finally {
            setBusy(false)
        }
    }

    return (
        <Panel title={t.admin.signInTitle} className="mx-auto mt-[12svh] w-[360px] max-w-[calc(100%-2rem)]">
            <form onSubmit={submit} className="grid gap-3">
                <label className="grid gap-1">
                    <span className="ui-label">{t.admin.password}</span>
                    <input
                        type="password"
                        autoComplete="current-password"
                        autoFocus
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="ui-field"
                    />
                </label>
                {code !== null && (
                    <label className="grid gap-1">
                        <span className="ui-label">{t.admin.code}</span>
                        <input
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            autoFocus
                            value={code}
                            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            className="ui-field"
                        />
                    </label>
                )}
                {isMockApi && <p className="ui-label">{t.admin.demoNote}</p>}
                {error && <p className="ui-error">{error}</p>}
                <div className="flex justify-end">
                    <button type="submit" className="ui-btn ui-btn-primary min-h-[40px] px-4" disabled={busy || !ready}>
                        {t.admin.signIn}
                    </button>
                </div>
            </form>
        </Panel>
    )
}
