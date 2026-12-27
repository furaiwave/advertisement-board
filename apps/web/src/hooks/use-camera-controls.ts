import { useEffect, useRef } from 'react'
import { panBy, zoomAt, type CameraUpdate } from '@/lib/camera'
import { motionEnabled } from '@/lib/motion'

export interface CameraControlHandlers {
    readonly update: (fn: CameraUpdate) => void
    /** A click or tap that did not drag. Coordinates are relative to the element. */
    readonly onTap: (x: number, y: number) => void
    readonly onHover: (pos: { x: number; y: number } | null) => void
    /** The person took the controls (wheel, drag, pinch): stop any camera flight. */
    readonly onInteract?: () => void
}

/** Pointer movement below this many pixels still counts as a click. */
const TAP_SLOP = 4
/** How much one pixel of wheel scrolling zooms, in natural-log units. */
const WHEEL_ZOOM_PER_PX = 0.0022
/** The zoom glide: the part of a wheel step still to come shrinks by e every this many ms. */
const ZOOM_TAU_MS = 75
/** Drag coasting: speed decays by e every this many ms after you let go. */
const COAST_TAU_MS = 260
/** Slower than this (px/ms) when you let go, and the board just stops. */
const COAST_MIN_SPEED = 0.15

/**
 * Wheel and pinch zoom around the pointer with a short glide, drag pans and coasts on release,
 * a click without dragging is a tap. Everything runs on one animation frame loop.
 */
export function useCameraControls(el: HTMLElement | null, handlers: CameraControlHandlers): void {
    const latest = useRef(handlers)
    useEffect(() => {
        latest.current = handlers
    })

    useEffect(() => {
        if (!el) return
        const local = (e: { clientX: number; clientY: number }) => {
            const r = el.getBoundingClientRect()
            return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height }
        }
        const update = (fn: CameraUpdate) => latest.current.update(fn)
        const interact = () => latest.current.onInteract?.()

        // ── Animation state ───────────────────────────────────────────────
        /** Wheel zoom still to apply (log units), and around which point (relative to the centre). */
        let zoomLeft = 0
        let zoomAt0 = { x: 0, y: 0 }
        /** Coasting velocity after a drag, px/ms. */
        let vx = 0
        let vy = 0
        let frame = 0
        let last = 0

        const tick = (now: number) => {
            const dt = Math.min(now - last, 50)
            last = now
            let busy = false
            if (Math.abs(zoomLeft) > 1e-4) {
                const step = zoomLeft * (1 - Math.exp(-dt / ZOOM_TAU_MS))
                zoomLeft -= step
                const at = zoomAt0
                update((c) => zoomAt(c, Math.exp(step), at.x, at.y))
                busy = true
            } else zoomLeft = 0
            if (Math.hypot(vx, vy) > 0.01) {
                const dx = vx * dt
                const dy = vy * dt
                update((c) => panBy(c, dx, dy))
                const decay = Math.exp(-dt / COAST_TAU_MS)
                vx *= decay
                vy *= decay
                busy = true
            } else vx = vy = 0
            frame = busy ? requestAnimationFrame(tick) : 0
        }
        const run = () => {
            if (frame) return
            last = performance.now()
            frame = requestAnimationFrame(tick)
        }

        const onWheel = (e: WheelEvent) => {
            e.preventDefault()
            interact()
            vx = vy = 0
            const p = local(e)
            const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * p.h : e.deltaY
            // Trackpad pinch arrives as ctrl+wheel with small deltas: make it as responsive as a wheel.
            const amount = -delta * WHEEL_ZOOM_PER_PX * (e.ctrlKey ? 4 : 1)
            zoomAt0 = { x: p.x - p.w / 2, y: p.y - p.h / 2 }
            if (!motionEnabled()) {
                update((c) => zoomAt(c, Math.exp(amount), zoomAt0.x, zoomAt0.y))
                return
            }
            zoomLeft += amount
            run()
        }

        // ── Pointers: one drags, two pinch ────────────────────────────────
        const pointers = new Map<number, { x: number; y: number }>()
        let moved = 0
        let pinch: { dist: number; mid: { x: number; y: number } } | null = null
        /** Recent drag samples, for the release velocity. */
        let samples: { t: number; x: number; y: number }[] = []

        const pinchState = () => {
            const [a, b] = [...pointers.values()]
            return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
        }

        const onDown = (e: PointerEvent) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return
            el.setPointerCapture(e.pointerId)
            interact()
            zoomLeft = 0
            vx = vy = 0
            const p = local(e)
            pointers.set(e.pointerId, { x: p.x, y: p.y })
            if (pointers.size === 1) {
                moved = 0
                samples = [{ t: e.timeStamp, x: p.x, y: p.y }]
            }
            if (pointers.size === 2) {
                pinch = pinchState()
                moved = TAP_SLOP + 1 // a pinch is never a tap
            }
        }

        const onMove = (e: PointerEvent) => {
            const p = local(e)
            if (e.pointerType === 'mouse') latest.current.onHover({ x: p.x, y: p.y })
            const prev = pointers.get(e.pointerId)
            if (!prev) return
            pointers.set(e.pointerId, { x: p.x, y: p.y })

            if (pointers.size >= 2 && pinch) {
                const now = pinchState()
                const factor = now.dist / Math.max(pinch.dist, 1)
                const pan = { x: now.mid.x - pinch.mid.x, y: now.mid.y - pinch.mid.y }
                const at = { x: now.mid.x - p.w / 2, y: now.mid.y - p.h / 2 }
                update((c) => zoomAt(panBy(c, pan.x, pan.y), factor, at.x, at.y))
                pinch = now
                return
            }
            const dx = p.x - prev.x
            const dy = p.y - prev.y
            moved += Math.abs(dx) + Math.abs(dy)
            samples.push({ t: e.timeStamp, x: p.x, y: p.y })
            if (samples.length > 6) samples.shift()
            if (moved > TAP_SLOP) update((c) => panBy(c, dx, dy))
        }

        const onUp = (e: PointerEvent) => {
            if (!pointers.has(e.pointerId)) return
            const p = local(e)
            pointers.delete(e.pointerId)
            if (pointers.size === 1) {
                // Back from a pinch to one finger: carry on dragging from where it is.
                pinch = null
                samples = []
                return
            }
            if (pointers.size > 0) return
            pinch = null
            if (moved <= TAP_SLOP) {
                latest.current.onTap(p.x, p.y)
                return
            }
            // Coast on with the speed of the last ~80 ms of the drag.
            const recent = samples.filter((s) => e.timeStamp - s.t < 80)
            if (recent.length >= 2 && motionEnabled()) {
                const a = recent[0]
                const b = recent[recent.length - 1]
                const dt = Math.max(b.t - a.t, 1)
                const speed = Math.hypot(b.x - a.x, b.y - a.y) / dt
                if (speed > COAST_MIN_SPEED) {
                    vx = (b.x - a.x) / dt
                    vy = (b.y - a.y) / dt
                    run()
                }
            }
        }
        const onCancel = (e: PointerEvent) => {
            pointers.delete(e.pointerId)
            if (pointers.size < 2) pinch = null
        }
        const onLeave = () => latest.current.onHover(null)

        el.addEventListener('wheel', onWheel, { passive: false })
        el.addEventListener('pointerdown', onDown)
        el.addEventListener('pointermove', onMove)
        el.addEventListener('pointerup', onUp)
        el.addEventListener('pointercancel', onCancel)
        el.addEventListener('pointerleave', onLeave)
        return () => {
            cancelAnimationFrame(frame)
            el.removeEventListener('wheel', onWheel)
            el.removeEventListener('pointerdown', onDown)
            el.removeEventListener('pointermove', onMove)
            el.removeEventListener('pointerup', onUp)
            el.removeEventListener('pointercancel', onCancel)
            el.removeEventListener('pointerleave', onLeave)
        }
    }, [el])
}
