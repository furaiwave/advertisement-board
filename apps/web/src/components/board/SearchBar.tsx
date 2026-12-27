import { useEffect, useState } from 'react'
import { LETTERS, isFiltering, type AdDto, type AdFilter } from '@packages/shared'
import { Panel } from '@/components/kit/Panel'
import { useApi } from '@/hooks/use-api'
import { useI18n } from '@/hooks/use-i18n'

interface Props {
    readonly filter: AdFilter
    readonly onFilter: (f: AdFilter) => void
    readonly onPick: (ad: AdDto) => void
    readonly onClose: () => void
}

const SEARCH_DEBOUNCE_MS = 200

const hostOf = (url: string): string => {
    try {
        return new URL(url).hostname.replace(/^www\./, '')
    } catch {
        return url
    }
}

/** "Find" panel: name search plus an A–Z strip. Both narrow the board; a result flies the camera to the ad. */
export function SearchBar({ filter, onFilter, onPick, onClose }: Props) {
    const api = useApi()
    const { t } = useI18n()
    /** What was found, and for which filter: while a newer search runs, these are the old results. */
    const [found, setFound] = useState<{ readonly for: AdFilter; readonly ads: readonly AdDto[]; readonly failed?: boolean } | null>(null)
    const [open, setOpen] = useState(false)
    const active = isFiltering(filter)

    useEffect(() => {
        if (!active) return
        let cancelled = false
        const timer = setTimeout(() => {
            api.search(filter, 30)
                .then((list) => !cancelled && setFound({ for: filter, ads: list }))
                .catch((err: unknown) => {
                    console.error('Search failed', err)
                    if (!cancelled) setFound({ for: filter, ads: [], failed: true })
                })
        }, SEARCH_DEBOUNCE_MS)
        return () => {
            cancelled = true
            clearTimeout(timer)
        }
    }, [api, filter, active])

    const results = found?.ads ?? []
    // Nothing to say until this very search has answered.
    const verdict = found?.for !== filter ? null : found.failed ? t.searchFailed : results.length === 0 ? t.nothingFound : null

    return (
        <Panel title={t.findTitle} onClose={onClose} closeLabel={t.close} className="ui-pinned pointer-events-auto w-[372px] max-w-full">
            <div className="relative">
                <input
                    type="search"
                    value={filter.query}
                    placeholder={t.searchPlaceholder}
                    aria-label={t.searchPlaceholder}
                    className="ui-field"
                    onChange={(e) => {
                        onFilter({ ...filter, query: e.target.value })
                        setOpen(true)
                    }}
                    onFocus={() => setOpen(true)}
                    onBlur={() => setTimeout(() => setOpen(false), 150)}
                />
                {open && active && (verdict !== null || results.length > 0) && (
                    <ul className="ui-list absolute top-full right-0 left-0 z-10 -mt-px max-h-72 overflow-y-auto">
                        {verdict !== null && <li className="ui-label px-[9px] py-[7px]">{verdict}</li>}
                        {results.map((ad) => (
                            <li key={ad.id}>
                                <button
                                    type="button"
                                    className="ui-list-item"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => {
                                        onPick(ad)
                                        setOpen(false)
                                    }}
                                >
                                    <span className="truncate font-semibold">{ad.title}</span>
                                    <span className="ui-label truncate">{hostOf(ad.linkUrl)}</span>
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            <div className="mt-3 grid gap-1.5">
                <span className="ui-label">{t.firstLetter}</span>
                <div className="flex flex-wrap gap-1" role="group" aria-label={t.firstLetter}>
                    {LETTERS.map((l) => (
                        <button
                            key={l}
                            type="button"
                            aria-pressed={filter.letter === l}
                            className="ui-btn ui-btn-sq ui-pixel text-[12px]"
                            onClick={() => onFilter({ ...filter, letter: filter.letter === l ? null : l })}
                        >
                            {l}
                        </button>
                    ))}
                </div>
            </div>

            {active && (
                <div className="mt-3 flex justify-end">
                    <button type="button" className="ui-link" onClick={() => onFilter({ letter: null, query: '' })}>
                        {t.clearFilter}
                    </button>
                </div>
            )}
        </Panel>
    )
}
