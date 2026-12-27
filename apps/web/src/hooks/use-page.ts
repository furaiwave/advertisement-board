import { useCallback, useEffect, useRef, useState } from 'react'
import type { Page } from '@packages/shared'
import { isSignedOut } from '@/lib/admin-api'

/**
 * Loads one page of a list whenever `load` changes (memoise it on the query), and reloads on demand.
 * An admin session that ended calls onDenied instead of showing an error.
 */
export function usePage<T>(load: () => Promise<Page<T>>, onDenied: () => void) {
    const [page, setPage] = useState<Page<T> | null>(null)
    const [error, setError] = useState<unknown>(null)
    const [tick, setTick] = useState(0)
    // Kept in a ref: a new onDenied each render must not trigger a new request.
    const denied = useRef(onDenied)
    useEffect(() => {
        denied.current = onDenied
    })

    useEffect(() => {
        let cancelled = false
        load()
            .then((p) => {
                if (cancelled) return
                setPage(p)
                setError(null)
            })
            .catch((err: unknown) => {
                if (cancelled) return
                if (isSignedOut(err)) denied.current()
                else setError(err)
            })
        return () => {
            cancelled = true
        }
    }, [load, tick])

    const reload = useCallback(() => setTick((n) => n + 1), [])
    return { page, error, reload }
}
