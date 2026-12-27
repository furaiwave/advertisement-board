import { useCallback, useEffect, useState } from 'react'
import { MAX_DEPTH, prefixOf, type AdDto, type AdId, type CellPath } from '@packages/shared'
import { useApi } from './use-api'

/** Deep enough to cover every cell that is drawn (≥ MIN_CELL_PX) under the anchor's parent. */
const FETCH_DEPTH = 12
const RETRY_MS = 5000

/**
 * Ads around the camera. Loads the subtree under the anchor's parent whenever the anchor
 * moves, and keeps everything already loaded so panning back is instant.
 */
export function useAds(anchor: CellPath) {
    const api = useApi()
    const [ads, setAds] = useState<ReadonlyMap<AdId, AdDto>>(() => new Map())
    // However deep the view, no ad lives below MAX_DEPTH: from there on there is nothing new to load.
    const under = prefixOf(anchor, Math.min(Math.max(0, anchor.length - 1), MAX_DEPTH))
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        let cancelled = false
        let retry: ReturnType<typeof setTimeout> | undefined
        api.list({ under, depth: FETCH_DEPTH })
            .then((list) => {
                // Keep them even if the camera has moved on: they are still ads on this board.
                if (list.length === 0) return
                setAds((prev) => {
                    const next = new Map(prev)
                    for (const ad of list) next.set(ad.id, ad)
                    return next
                })
            })
            .catch((err: unknown) => {
                console.error('Failed to load ads', err)
                if (!cancelled) retry = setTimeout(() => setAttempt((n) => n + 1), RETRY_MS)
            })
        return () => {
            cancelled = true
            clearTimeout(retry)
        }
    }, [api, under, attempt])

    const add = useCallback((ad: AdDto) => setAds((prev) => new Map(prev).set(ad.id, ad)), [])

    return { ads, add }
}
