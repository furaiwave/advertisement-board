import { z } from 'zod'

/**
 * Longest path that is sent or stored: far finer than any ad needs. The camera itself may go
 * deeper without limit (see apps/web/src/lib/camera.ts).
 */
export const MAX_DEPTH = 48

export type Quadrant = '0' | '1' | '2' | '3'
export const QUADRANTS = ['0', '1', '2', '3'] as const satisfies 
readonly Quadrant[]

export const CellPathSchema = z.string().regex(/^[0-3]*$/).max(MAX_DEPTH).brand<'CellPath'>()
export type CellPath = z.infer<typeof CellPathSchema>
export const ROOT = CellPathSchema.parse('')

export type IsCellPath<S extends string> = S extends '' ? true : S extends `${Quadrant}${infer Rest}` ? IsCellPath<Rest>: false
export const cellPath = <const S extends string>(
    literal: IsCellPath<S> extends true ? S: never
): CellPath => CellPathSchema.parse(literal)

export const isQuadrant = (c: string): c is Quadrant => c === '0' || c === '1' || c === '2' || c === '3'
export const qx = (q: Quadrant): 0 | 1 => (q === '1' || q === '3' ? 1 : 0)
export const qy = (q: Quadrant): 0 | 1 => (q === '2' || q === '3' ? 1 : 0 )
export const quadrantOf = (right: boolean, down: boolean): Quadrant => down ? (right ? '3' : '2') : right ? '1' : '0'

export const prefixOf = (p: CellPath, n: number): CellPath => p.slice(0, n) as CellPath
export const appendQuadrant = (p: CellPath, q: Quadrant): CellPath => `${p}${q}` as CellPath

export const splitLast = (
    p: CellPath,
): { readonly parent: CellPath; readonly last: Quadrant } | null => {
    const last = p.slice(-1)
    return isQuadrant(last) ? { parent: prefixOf(p, p.length - 1), last} : null
}