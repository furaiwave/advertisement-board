import { useCallback, useMemo, useRef, useState } from 'react'
import {
    ASPECT_MAX,
    ASPECT_MIN,
    MIN_AMOUNT_CENTS,
    NO_FILTER,
    findPlacement,
    isFiltering,
    matchesFilter,
    sizeOf,
    type AdDto,
    type AdFilter,
    type CellPath,
} from '@packages/shared'
import { BoardCanvas, type Flight, type Marker, type Placing } from '@/components/board/BoardCanvas'
import { PostAdDialog } from '@/components/board/PostAdDialog'
import { SearchBar } from '@/components/board/SearchBar'
import { LanguageSwitcher } from '@/components/LanguageSwitcher'
import { MotionSwitch } from '@/components/MotionSwitch'
import { parseAmount } from '@/lib/amount'
import { BoxIndex } from '@/lib/box-index'
import { ROOT_CAMERA, type Camera, type CameraUpdate } from '@/lib/camera'
import { adTarget, flightEnd } from '@/lib/flight'
import { boxRect } from '@/lib/geometry'
import { buildScene } from '@/lib/scene'
import { useAds } from '@/hooks/use-ads'
import { isMockApi, useAdmin } from '@/hooks/use-api'
import { useI18n } from '@/hooks/use-i18n'

/** How far the ad form reaches in from the side it opens on, plus room for a logo there. */
const FORM_REACH = 540

export function BoardPage() {
    const { t } = useI18n()
    const { admin } = useAdmin()
    const [camera, setCamera] = useState<Camera>(ROOT_CAMERA)
    const [filter, setFilter] = useState<AdFilter>(NO_FILTER)
    const [placing, setPlacing] = useState(false)
    /** Where the buyer clicked, while the ad form is open. */
    const [point, setPoint] = useState<CellPath | null>(null)
    const [formSide, setFormSide] = useState<'left' | 'right'>('right')
    const [amountText, setAmountText] = useState(String(MIN_AMOUNT_CENTS / 100))
    /** A bigger logo than the amount buys (as the amount that would buy it), or null for the size it buys. */
    const [sizeCents, setSizeCents] = useState<number | null>(null)
    /** The logo's width / height, once it has loaded: the ad takes its shape. */
    const [aspect, setAspect] = useState(1)
    const [flight, setFlight] = useState<Flight | null>(null)
    const [findOpen, setFindOpen] = useState(() => window.matchMedia?.('(min-width: 768px)').matches ?? true)
    const { ads, add } = useAds(camera.anchor)

    const onCamera = useCallback((fn: CameraUpdate) => setCamera(fn), [])
    const flyTo = useCallback((to: Flight['to']) => setFlight((f) => ({ to, key: (f?.key ?? 0) + 1 })), [])
    const onAspect = useCallback((a: number) => setAspect(Math.min(Math.max(a, ASPECT_MIN), ASPECT_MAX)), [])

    /** Every loaded ad, filter or not: a spot is taken whether or not it is shown. */
    const taken = useMemo(() => new BoxIndex([...ads.values()].map((a) => ({ ...a.box, stretched: a.stretched }))), [ads])
    const scene = useMemo(
        () => buildScene([...ads.values()].filter((a) => matchesFilter(a.title, filter))),
        [ads, filter],
    )

    const amountCents = parseAmount(amountText)
    // The browser's guess; the server makes the same choice with everything it knows, and wins.
    const spotFor = useCallback(
        (p: CellPath, cents: number) => {
            const size = sizeOf({ amountCents: cents, sizeCents: sizeCents ?? undefined })
            return findPlacement(p, size.sizeCents, aspect, (q) => taken.query(q), size.stretched)
        },
        [aspect, taken, sizeCents],
    )
    const spot = useMemo(
        () => (point !== null && amountCents !== null ? spotFor(point, amountCents) : null),
        [point, amountCents, spotFor],
    )

    const placingProps = useMemo<Placing | null>(
        () =>
            placing && point === null
                ? { spotFor: (p) => spotFor(p, amountCents ?? MIN_AMOUNT_CENTS), hoverLabel: t.hoverHere }
                : null,
        [placing, point, spotFor, amountCents, t],
    )
    const marker = useMemo<Marker | null>(() => (spot ? { box: spot, label: t.markerLabel } : null), [spot, t])

    const pickPoint = useCallback((p: CellPath, fromRight: number) => {
        setPoint(p)
        // The form must not cover the spot it previews.
        setFormSide(fromRight < FORM_REACH ? 'left' : 'right')
    }, [])

    const boardRef = useRef<HTMLDivElement>(null)
    const findRef = useRef<HTMLDivElement>(null)
    /** Fly to a search result. Near the board's edge it cannot be centred: if it ends up under the Find panel, put that away. */
    const pick = (ad: AdDto) => {
        flyTo(ad.box)
        const board = boardRef.current?.getBoundingClientRect()
        const panel = findRef.current?.getBoundingClientRect()
        if (!board || !panel) return
        const { width: w, height: h } = board
        const r = boxRect(flightEnd(adTarget(ad.box), w, h), w, h, ad.box)
        if (r.x < panel.right - board.left && r.y < panel.bottom - board.top) setFindOpen(false)
    }

    const openAd = useCallback((ad: AdDto) => {
        window.open(ad.linkUrl, '_blank', 'noopener,noreferrer')
    }, [])

    const shownFilter = [filter.letter, filter.query.trim()].filter(Boolean).join(' ')

    return (
        <div className="ui flex h-svh w-full flex-col overflow-hidden text-left">
            <header className="relative z-30 flex h-[60px] shrink-0 items-center gap-3 border-b border-black bg-white px-3 sm:gap-6 md:px-6">
                <a href="/" className="ui-pixel shrink-0 text-[19px] leading-none text-black no-underline sm:text-[26px]" aria-label="Ad board">
                    AD/BOARD
                </a>
                <nav className="hidden items-center gap-4 md:flex" aria-label={t.findTitle}>
                    <button type="button" className="ui-link" aria-pressed={findOpen} onClick={() => setFindOpen((o) => !o)}>
                        {t.find}
                    </button>
                    <button type="button" className="ui-link" onClick={() => flyTo('home')}>
                        {t.home}
                    </button>
                    {admin && (
                        <a href="/admin" className="ui-link">
                            {t.adminBadge}
                        </a>
                    )}
                </nav>
                <div className="ml-auto flex items-center gap-3 sm:gap-4">
                    <span className="hidden lg:inline-flex">
                        <MotionSwitch />
                    </span>
                    <LanguageSwitcher />
                    <button
                        type="button"
                        className="ui-btn ui-btn-primary min-h-[40px] px-3 sm:px-4"
                        aria-pressed={placing}
                        onClick={() => {
                            setPoint(null)
                            setPlacing((p) => !p)
                        }}
                    >
                        {placing ? (
                            t.cancel
                        ) : (
                            <>
                                <span className="sm:hidden">{t.placeAdShort}</span>
                                <span className="hidden sm:inline">{t.placeAd}</span>
                            </>
                        )}
                    </button>
                </div>
            </header>

            <main className="board-frame relative min-h-0 flex-1">
                <div ref={boardRef} className="board-inside">
                    <BoardCanvas
                        camera={camera}
                        onCamera={onCamera}
                        scene={scene}
                        placing={placingProps}
                        marker={marker}
                        flight={flight}
                        onAdClick={openAd}
                        onPointPick={pickPoint}
                        onTooClose={flyTo}
                        zoomTitle={t.zoom}
                    />
                </div>

                {findOpen && (
                    <div ref={findRef} className="pointer-events-none absolute top-5 left-4 z-20 max-w-[calc(100%-2rem)]">
                        <SearchBar
                            filter={filter}
                            onFilter={setFilter}
                            onPick={pick}
                            onClose={() => setFindOpen(false)}
                        />
                    </div>
                )}
            </main>

            <footer className="ui-band relative z-30 flex h-10 shrink-0 items-center gap-4 px-4 md:px-6">
                <button type="button" className="ui-link md:hidden" aria-pressed={findOpen} onClick={() => setFindOpen((o) => !o)}>
                    {t.find}
                </button>
                <button type="button" className="ui-link md:hidden" onClick={() => flyTo('home')}>
                    {t.home}
                </button>
                <p className="hidden min-w-0 flex-1 truncate sm:block">{placing ? t.hintPlace : t.hintBrowse}</p>
                {!findOpen && isFiltering(filter) && (
                    <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-semibold">
                            <span className="hidden sm:inline">{t.showingOnly(shownFilter)}</span>
                            <span className="sm:hidden">{shownFilter}</span>
                        </span>
                        <button type="button" className="ui-link" onClick={() => setFilter(NO_FILTER)}>
                            {t.clearFilter}
                        </button>
                    </span>
                )}
                {isMockApi && (
                    <span className="ui-tag ml-auto shrink-0" data-tone="ink" title={t.demoNote}>
                        {t.demo}
                    </span>
                )}
            </footer>

            <PostAdDialog
                point={point}
                side={formSide}
                amountCents={amountCents}
                amountText={amountText}
                onAmountText={setAmountText}
                sizeCents={sizeCents}
                onSizeCents={setSizeCents}
                onAspect={onAspect}
                spot={spot}
                onClose={() => setPoint(null)}
                onPlaced={(ad) => {
                    add(ad)
                    setPoint(null)
                    setPlacing(false)
                }}
            />
        </div>
    )
}
