import { useSyncExternalStore } from 'react'

/**
 * Whether the board animates: the zoom glide, drag coasting and camera flights. Starts from the
 * system's "reduce motion" setting; the (Motion) switch overrides it and is remembered.
 */
const KEY = 'advertisement-board:motion'
const listeners = new Set<() => void>()

const systemReduces = () =>
    typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)

export function motionOn(): boolean {
    try {
        const stored = localStorage.getItem(KEY)
        if (stored === 'on') return true
        if (stored === 'off') return false
    } catch {
        // Storage blocked: fall back to the system setting.
    }
    return !systemReduces()
}

export function setMotion(on: boolean): void {
    try {
        localStorage.setItem(KEY, on ? 'on' : 'off')
    } catch {
        // Not remembered, but still applies for this visit.
    }
    current = on
    for (const l of listeners) l()
}

let current: boolean | null = null
const snapshot = () => (current ??= motionOn())
const subscribe = (l: () => void) => {
    listeners.add(l)
    return () => listeners.delete(l)
}

export function useMotion(): [boolean, (on: boolean) => void] {
    return [useSyncExternalStore(subscribe, snapshot, snapshot), setMotion]
}

/** For code outside React (the animation loops): read once per gesture. */
export const motionEnabled = (): boolean => snapshot()
