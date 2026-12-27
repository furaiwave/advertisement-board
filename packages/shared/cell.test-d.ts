import { cellPath, type CellPath, type IsCellPath } from "./cell";

type Expect<T extends true> = T
type ExpectNot<T extends false> = T

export type Cases = [
    Expect<IsCellPath<''>>,
    Expect<IsCellPath<'0123'>>,
    ExpectNot<IsCellPath<'012x'>>,
    ExpectNot<IsCellPath<'4'>>,
]

export const ok: CellPath = cellPath('0123')

// @ts-expect-error — 'x' is not a quadrant digit
export const typo = cellPath('012x')

// @ts-expect-error — a raw string is not a CellPath: the brand blocks it
export const raw: CellPath = '0123'