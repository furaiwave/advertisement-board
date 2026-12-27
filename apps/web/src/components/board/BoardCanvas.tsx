import { useCallback, useEffect, useRef, useState } from 'react'
import type { AdBox, AdDto, CellPath } from '@packages/shared'
import { fitView, type Camera, type CameraUpdate } from '@/lib/camera'
import { drawBoard, drawMarker } from '@/lib/draw-board'
import { MAX_FLIGHT_MS, adTarget, flightDone, flightEnd, flightStep, homeTarget, type FlightTarget } from '@/lib/flight'
import { adAt, boxRect, pointAt } from '@/lib/geometry'
import { motionEnabled } from '@/lib/motion'
import type { Scene } from '@/lib/scene'
import { useCameraControls } from '@/hooks/use-camera-controls'
import { useElementSize } from '@/hooks/use-element-size'

/** Set while the buyer is choosing where their ad goes. */
export interface Placing {
    /** Where the ad would land if they clicked this point (or null: nothing free). */
    readonly spotFor: (point: CellPath) => AdBox | null
    readonly hoverLabel: string
}

/** A spot to mark on the board, e.g. where the ad being written will go. */
export interface Marker {
    readonly box: AdBox
    readonly label: string
}

/** Ask the board to fly the camera somewhere; a new `key` starts a new flight. */
export interface Flight {
    readonly to: 'home' | AdBox
    readonly key: number
}

interface Props {
    readonly camera: Camera
    readonly onCamera: (fn: CameraUpdate) => void
    readonly scene: Scene
    readonly placing: Placing | null
    readonly marker: Marker | null
    readonly flight: Flight | null
    readonly onAdClick: (ad: AdDto) => void
    /** A click on the board while placing: the deepest cell under the pointer, and how far it is from the right edge in pixels. */
    readonly onPointPick: (point: CellPath, fromRight: number) => void
    /** They clicked while zoomed in so close that the ad would not fit in the view. */
    readonly onTooClose: (spot: AdBox) => void
    /** Tooltip for the zoom readout. */
    readonly zoomTitle: string
}

/** How far in you are: the board's width on screen against the view (1× = the whole board fits). */
const formatZoom = (c: Camera, w: number, h: number): string => {
    // As a power of ten: the zoom has no limit, and soon outgrows ordinary numbers.
    const power = Math.log10(c.size / Math.max(w, h)) + c.anchor.length * Math.log10(2)
    if (power >= 15) return `×10^${Math.floor(power)}`
    const z = 10 ** power
    return `×${z < 10 ? z.toFixed(1) : new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(z)}`
}

const hostOf = (url: string): string => {
    try {
        return new URL(url).hostname.replace(/^www\./, '')
    } catch {
        return url
    }
}


export function BoardCanvas({ camera, onCamera, scene, placing, marker, flight, onAdClick, onPointPick, onTooClose, zoomTitle }: Props) {
    const [sizeRef, { width, height }] = useElementSize<HTMLDivElement>()
    // State so the controls re-subscribe when the canvas mounts; the ref is what drawing writes to.
    const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null)
    const canvasRef = useRef<HTMLCanvasElement | null>(null)
    const attachCanvas = useCallback((el: HTMLCanvasElement | null) => {
        canvasRef.current = el
        setCanvas(el)
    }, [])
    const [hover, setHover] = useState<{ x: number; y: number } | null>(null)
    const [imageTick, setImageTick] = useState(0)
    const frame = useRef(0)
    const flightFrame = useRef(0)
    const cameraRef = useRef(camera)
    useEffect(() => {
        cameraRef.current = camera
    }, [camera])

    /** Every camera change goes through here: the board always fills the view, no edges showing. */
    const update = useCallback(
        (fn: CameraUpdate) => onCamera((c) => (width > 0 && height > 0 ? fitView(fn(c), width, height) : fn(c))),
        [onCamera, width, height],
    )
    const stopFlight = useCallback(() => {
        cancelAnimationFrame(flightFrame.current)
        flightFrame.current = 0
    }, [])

    // On resize (and first layout), fit the camera to the new size.
    useEffect(() => {
        if (width > 0 && height > 0) update((c) => c)
    }, [width, height, update])

    // Fly: glide each frame until the target is reached, or snap after MAX_FLIGHT_MS.
    useEffect(() => {
        if (!flight || width === 0 || height === 0) return
        const target: FlightTarget = flight.to === 'home' ? homeTarget(width, height) : adTarget(flight.to)
        if (!motionEnabled()) {
            onCamera(() => flightEnd(target, width, height))
            return
        }
        const started = performance.now()
        let last = started
        // Worked out from the last rendered camera (React renders between animation frames).
        const tick = (now: number) => {
            const dt = Math.min(now - last, 50)
            last = now
            const late = now - started > MAX_FLIGHT_MS
            const next = late ? flightEnd(target, width, height) : flightStep(cameraRef.current, width, height, target, dt)
            const done = late || flightDone(next, width, height, target)
            cameraRef.current = next
            onCamera(() => next)
            flightFrame.current = done ? 0 : requestAnimationFrame(tick)
        }
        flightFrame.current = requestAnimationFrame(tick)
        return stopFlight
        // Only a new flight request restarts it, not every resize.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [flight?.key])

    useCameraControls(canvas, {
        update,
        onHover: setHover,
        onInteract: stopFlight,
        onTap: (x, y) => {
            if (placing) {
                const point = pointAt(camera, width, height, x, y)
                onPointPick(point, width - x)
                const spot = placing.spotFor(point)
                const r = spot && boxRect(camera, width, height, spot)
                if (spot && r && (r.w > width || r.h > height)) onTooClose(spot)
                return
            }
            const hit = adAt(camera, width, height, x, y, scene)
            if (hit) onAdClick(hit.ad)
        },
    })

    // The board itself only follows the pointer while placing an ad: do not redraw it on every move.
    const ghostAt = placing ? hover : null
    useEffect(() => {
        const canvas = canvasRef.current
        if (!canvas || width === 0 || height === 0) return
        const dpr = window.devicePixelRatio || 1
        const pw = Math.round(width * dpr)
        const ph = Math.round(height * dpr)
        // Setting the size, even to the same value, throws the canvas away: only when it changed.
        if (canvas.width !== pw) canvas.width = pw
        if (canvas.height !== ph) canvas.height = ph
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

        // A logo finished loading: redraw once on the next frame, however many arrive.
        const onImage = () => {
            if (frame.current) return
            frame.current = requestAnimationFrame(() => {
                frame.current = 0
                setImageTick((t) => t + 1)
            })
        }
        drawBoard(ctx, camera, width, height, scene, onImage)

        if (marker) {
            const r = boxRect(camera, width, height, marker.box)
            drawMarker(ctx, r.x, r.y, r.w, r.h, marker.label, true, width, height)
        } else if (placing && ghostAt) {
            const spot = placing.spotFor(pointAt(camera, width, height, ghostAt.x, ghostAt.y))
            if (spot) {
                const r = boxRect(camera, width, height, spot)
                drawMarker(ctx, r.x, r.y, r.w, r.h, placing.hoverLabel, false, width, height)
            }
        }
    }, [canvas, width, height, camera, scene, placing, marker, ghostAt, imageTick])

    useEffect(
        () => () => {
            cancelAnimationFrame(frame.current)
            cancelAnimationFrame(flightFrame.current)
        },
        [],
    )

    const hovered = !placing && hover !== null ? adAt(camera, width, height, hover.x, hover.y, scene) : null
    // The card sits below-right of the pointer, flipped near the right and bottom edges.
    const cardLeft = hover && hover.x > width - 260 ? undefined : (hover?.x ?? 0) + 16
    const cardRight = hover && hover.x > width - 260 ? width - hover.x + 12 : undefined
    const cardTop = hover && hover.y > height - 70 ? (hover?.y ?? 0) - 52 : (hover?.y ?? 0) + 20

    return (
        <div ref={sizeRef} className="absolute inset-0 z-10 overflow-hidden">
            <canvas
                ref={attachCanvas}
                className="block size-full touch-none"
                style={{ width, height, cursor: placing ? 'crosshair' : hovered ? 'pointer' : 'grab' }}
            />
            {hovered && (
                <div
                    className="board-card pointer-events-none absolute max-w-[240px]"
                    style={{ left: cardLeft, right: cardRight, top: cardTop }}
                    role="tooltip"
                >
                    <div className="truncate font-semibold">{hovered.ad.title}</div>
                    <div className="ui-label truncate">{hostOf(hovered.ad.linkUrl)}</div>
                </div>
            )}
            {width > 0 && (
                <div className="ui-pixel board-note pointer-events-none absolute right-4 bottom-4 z-20 px-2 pt-1.5 pb-1 text-[18px] leading-none" title={zoomTitle}>
                    {formatZoom(camera, width, height)}
                </div>
            )}
        </div>
    )
}
