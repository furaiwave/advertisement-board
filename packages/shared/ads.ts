import { z } from 'zod'
import { CellPathSchema } from './cell'
import { LETTERS } from './filter'
import { MAX_AMOUNT_CENTS, MIN_AMOUNT_CENTS } from './pricing'
import { AdBoxSchema, AspectSchema, MAX_SIZE_AMOUNT_CENTS } from './spot'

export const AdIdSchema = z.string().uuid().brand<'AdId'>()
export type AdId = z.infer<typeof AdIdSchema>

/** An https link with no user:password@ part (a classic way to disguise where a link goes). */
const HttpsUrl = z
    .string()
    .max(2048)
    .url()
    .startsWith('https://')
    .refine((u) => {
        // Runs even when .url() already failed, so it must not throw on half-typed input.
        try {
            const url = new URL(u)
            return url.username === '' && url.password === ''
        } catch {
            return false
        }
    }, 'Links may not contain a user name or password')

/** Control characters, bidi overrides and zero-width spaces: invisible, and able to make text read differently from what it is. */
const HIDDEN_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/
/** At least one character you can see (joiners and other format characters alone don't count). */
const VISIBLE = /[^\p{C}\p{Z}\p{M}\u115F\u1160\u3164\uFFA0]/u
const LINE_BREAKS = /[\r\n]/
const plainText = (max: number, opts: { multiline: boolean }) =>
    z
        .string()
        .trim()
        .max(max)
        .refine((s) => !HIDDEN_CHARS.test(s), 'Contains invisible control characters')
        .refine((s) => opts.multiline || !LINE_BREAKS.test(s), 'Must be a single line')

/** Logo file types the server accepts for upload (it checks the file's bytes, not its name). */
export const LOGO_EXTENSIONS = ['png', 'jpg', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico'] as const
export type LogoExtension = (typeof LOGO_EXTENSIONS)[number]
export const LOGO_MAX_BYTES = 10 * 1024 * 1024
/** Longest side, in pixels, of a raster logo: bigger ones cost visitors a lot of memory to decode. */
export const LOGO_MAX_SIDE = 8192

/** Where an uploaded logo is served from. */
export const UPLOAD_URL_PREFIX = '/api/uploads/'
const UploadedLogoUrl = z
    .string()
    .regex(new RegExp(`^${UPLOAD_URL_PREFIX}[0-9a-f-]{36}\\.(${LOGO_EXTENSIONS.join('|')})$`))

/** Only the in-browser demo stores logos inline; the server refuses these. */
export const DATA_URL_PREFIX = 'data:image/'
const InlineLogoUrl = z.string().startsWith(DATA_URL_PREFIX).max(3_000_000)

/** A logo: a file uploaded to us, or any https link. */
export const ImageUrlSchema = z.union([UploadedLogoUrl, HttpsUrl, InlineLogoUrl])

/** What the buyer writes: everything about an ad except where it sits. */
export const AdContentSchema = z
    .object({
        title: plainText(80, { multiline: false }).pipe(z.string().regex(VISIBLE)),
        description: plainText(500, { multiline: true }),
        imageUrl: ImageUrlSchema,
        /** Where a click on the logo takes you. */
        linkUrl: HttpsUrl,
    })
    .strict()

export type AdContent = z.output<typeof AdContentSchema>

const ALL_HIDDEN_CHARS = new RegExp(HIDDEN_CHARS, 'g')
/**
 * Text saved under older, looser rules, made to fit today's. For reading what is already stored:
 * one odd ad must not make a whole list fail.
 */
export function repairText<T extends { title: string; description: string }>(ad: T): T {
    const title = ad.title.replace(ALL_HIDDEN_CHARS, '').replace(/[\r\n]+/g, ' ').trim().slice(0, 80)
    const description = ad.description.replace(ALL_HIDDEN_CHARS, '').trim().slice(0, 500)
    return { ...ad, title: VISIBLE.test(title) ? title : '—', description }
}

/** An ad and where it sits: a free rectangle on the board (see spot.ts). */
export const PlaceAdSchema = AdContentSchema.extend({
    box: AdBoxSchema,
    /** Bigger than its price buys: logos paid for at full price may go on top of it. */
    stretched: z.boolean().default(false),
}).strict()
export type PlaceAd = z.output<typeof PlaceAdSchema>

export const AmountCentsSchema = z.number().int().min(MIN_AMOUNT_CENTS).max(MAX_AMOUNT_CENTS)

/**
 * A request to put an ad on the board: the buyer clicked `point` (a deep cell under the pointer),
 * chose how much to pay, and has a logo of `aspect` (width / height). The server works out the
 * exact spot (see findPlacement).
 */
export const PlaceRequestSchema = z
    .object({
        ad: AdContentSchema,
        point: CellPathSchema,
        amountCents: AmountCentsSchema,
        /**
         * The size the buyer wants, as the amount that buys it at full price. Leave it out for the
         * size `amountCents` buys; ask for more and the ad is `stretched` (big logo, small price).
         */
        sizeCents: z.number().int().min(MIN_AMOUNT_CENTS).max(MAX_SIZE_AMOUNT_CENTS).optional(),
        aspect: AspectSchema,
    })
    .strict()

export type PlaceRequest = z.output<typeof PlaceRequestSchema>

export const AdDtoSchema = PlaceAdSchema.extend({
    id: AdIdSchema,
    createdAt: z.string().datetime(),
})

export type AdDto = z.output<typeof AdDtoSchema>

/** Ads that can show around the cell `under`: in it and next to it, down to `depth` levels below, and bigger ones over it. */
export const AdsQuerySchema = z
    .object({
        under: CellPathSchema,
        depth: z.coerce.number().int().min(1).max(12),
    })
    .strict()

export type AdsQuery = z.output<typeof AdsQuerySchema>

export const AdsSearchSchema = z
    .object({
        q: z.string().trim().max(80).default(''),
        letter: z.enum(LETTERS).optional(),
        limit: z.coerce.number().int().min(1).max(50).default(20),
    })
    .strict()

export type AdsSearch = z.output<typeof AdsSearchSchema>

/** POST /orders: the cell is reserved and a PayPal order opened for the amount. */
export const CreateOrderResultSchema = z.object({
    orderId: z.string().min(1),
    amountCents: AmountCentsSchema,
    box: AdBoxSchema,
})

export type CreateOrderResult = z.output<typeof CreateOrderResultSchema>

export const UploadResultSchema = z.object({ url: UploadedLogoUrl })
export type UploadResult = z.output<typeof UploadResultSchema>

/** GET /config: what the browser needs to show the PayPal button. null = payments not set up. */
export const PublicConfigSchema = z.object({
    paypal: z
        .object({
            clientId: z.string().min(1),
            environment: z.enum(['sandbox', 'production']),
        })
        .nullable(),
})

export type PublicConfig = z.output<typeof PublicConfigSchema>

// ── Admin ────────────────────────────────────────────────────────────────────

export const AdminLoginSchema = z
    .object({
        password: z.string().min(1).max(1024),
        /** From the authenticator app, when the server asks for one. */
        code: z.string().regex(/^\d{6}$/).optional(),
    })
    .strict()

export const AdminAdDtoSchema = AdDtoSchema.extend({
    /** What was paid; 0 for ads an admin placed for free. */
    amountCents: z.number().int().min(0),
    hidden: z.boolean(),
    paypalOrderId: z.string().nullable(),
})

export type AdminAdDto = z.output<typeof AdminAdDtoSchema>

export const AdminAdEditSchema = AdContentSchema.partial()
    .extend({ hidden: z.boolean().optional() })
    .strict()

export type AdminAdEdit = z.output<typeof AdminAdEditSchema>

const PageQuery = {
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
}

export const AdminAdsQuerySchema = z
    .object({
        q: z.string().trim().max(80).default(''),
        status: z.enum(['all', 'visible', 'hidden']).default('all'),
        ...PageQuery,
    })
    .strict()

export type AdminAdsQuery = z.output<typeof AdminAdsQuerySchema>

/**
 * pending: reserved, waiting for PayPal. completed: paid and placed. review: PayPal took a different
 * amount than we asked for, check it by hand. refunded: the money went back, so the ad was hidden.
 * paid_conflict: only in old records (paid, spot lost, refund it).
 */
export const ORDER_STATUSES = ['pending', 'completed', 'review', 'refunded', 'paid_conflict'] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

export const AdminOrdersQuerySchema = z
    .object({
        status: z.enum(ORDER_STATUSES).optional(),
        ...PageQuery,
    })
    .strict()

export type AdminOrdersQuery = z.output<typeof AdminOrdersQuerySchema>

export const OrderDtoSchema = z.object({
    id: z.string(),
    paypalOrderId: z.string().nullable(),
    path: CellPathSchema,
    title: z.string(),
    amountCents: z.number().int(),
    status: z.enum(ORDER_STATUSES),
    captureId: z.string().nullable(),
    payerEmail: z.string().nullable(),
    createdAt: z.string(),
    expiresAt: z.string(),
})

export type OrderDto = z.output<typeof OrderDtoSchema>

export const pageSchema = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), total: z.number().int() })
export interface Page<T> {
    readonly items: T[]
    readonly total: number
}
