import { useCallback, useState } from 'react'

export interface Size {
    readonly width: number
    readonly height: number
}

/** Pass the returned ref to an element to track its CSS-pixel size. */
export function useElementSize<T extends HTMLElement>(): [(el: T | null) => void, Size] {
    const [size, setSize] = useState<Size>({ width: 0, height: 0 })

    const ref = useCallback((el: T | null) => {
        if (!el) return
        const observer = new ResizeObserver(([entry]) => {
            const { width, height } = entry.contentRect
            setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
        })
        observer.observe(el)
        return () => observer.disconnect()
    }, [])

    return [ref, size]
}
