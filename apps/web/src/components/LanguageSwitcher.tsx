import { LANGS, LANG_META } from '@/lib/i18n'
import { useI18n } from '@/hooks/use-i18n'

/** (EN) (RU) */
export function LanguageSwitcher() {
    const { lang, setLang, t } = useI18n()
    return (
        <div role="group" aria-label={t.language} className="flex gap-1.5">
            {LANGS.map((l) => (
                <button key={l} type="button" aria-pressed={lang === l} className="ui-link" onClick={() => setLang(l)}>
                    {LANG_META[l].label}
                </button>
            ))}
        </div>
    )
}
