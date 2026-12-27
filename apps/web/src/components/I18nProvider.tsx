import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { DEFAULT_LANG, DICTS, I18nContext, LANG_STORAGE_KEY, isLang, type Lang } from '@/lib/i18n'

const initialLang = (): Lang => {
    try {
        const stored = localStorage.getItem(LANG_STORAGE_KEY)
        if (isLang(stored)) return stored
    } catch {
        /* storage blocked */
    }
    return DEFAULT_LANG
}

/** English by default; the visitor's choice is remembered in this browser. */
export function I18nProvider({ children }: { readonly children: ReactNode }) {
    const [lang, setLang] = useState<Lang>(initialLang)

    useEffect(() => {
        document.documentElement.lang = lang
        try {
            localStorage.setItem(LANG_STORAGE_KEY, lang)
        } catch {
            /* storage blocked */
        }
    }, [lang])

    const value = useMemo(() => ({ lang, t: DICTS[lang], setLang }), [lang])
    return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}
