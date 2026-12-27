import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { z } from 'zod';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import {
  AdsRepository,
  assertStorableLogo,
  nearbyWhere,
} from '../ads/ads.repository';
import { fail } from '../common/errors';
import { Vault } from '../common/vault';
import { CONFIG, type AppConfig } from '../config';
import { DB, transaction } from '../db/database';
import { LogoStore } from '../uploads/logo-store';
import {
  PlaceAdSchema,
  findPlacement,
  formatUsd,
  repairText,
  sizeOf,
  type AdBox,
  type AdDto,
  type AdminAdDto,
  type AdminOrdersQuery,
  type CellPath,
  type CreateOrderResult,
  type NearbyQuery,
  type Obstacle,
  type OrderDto,
  type OrderStatus,
  type Page,
  type PlaceAd,
  type PlaceRequest,
} from '../shared';
import {
  CURRENCY,
  PAYPAL,
  PayPalError,
  type CaptureResult,
  type PayPalGateway,
  type SignedMessage,
} from './paypal.gateway';

interface OrderRow {
  id: string;
  paypal_order_id: string | null;
  path: string;
  payload: string;
  amount_cents: number;
  status: OrderStatus;
  capture_id: string | null;
  payer_email: string | null;
  created_at: string;
  expires_at: string;
}

/**
 * Live reservations one visitor may hold at once. Starting another releases their oldest, so a
 * buyer who retries is never stuck, but nobody can fence off a large part of the board.
 */
export const MAX_PENDING_PER_CLIENT = 3;

/** How long reconcile() leaves a capture alone (it may still be under way)… */
export const RECONCILE_AFTER_MS = 60_000;
/** …and how long it keeps asking. Bank payments can take PayPal more than a week. */
export const RECONCILE_FOR_MS = 21 * 24 * 60 * 60_000;
/** PayPal buyers can open a dispute for 180 days: until then, look once a day for refunds. */
export const REFUND_WATCH_MS = 190 * 24 * 60 * 60_000;
export const REFUND_CHECK_EVERY_MS = 24 * 60 * 60_000;
/** Checkouts nobody paid are forgotten after this long. PayPal drops them far sooner. */
export const UNPAID_KEPT_MS = 30 * 24 * 60 * 60_000;
/** The parts of PayPal's messages about a payment that we use. */
const PaymentEventSchema = z.object({
  event_type: z.enum(['PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED']),
  resource: z.object({
    id: z.string().max(64),
    links: z.array(z.object({ href: z.string().max(500) })).default([]),
  }),
});
const CAPTURE_LINK = /\/v2\/payments\/captures\/([A-Z0-9-]{1,64})$/i;

/** Ties an encrypted email to its order, so it can't be passed off as another buyer's. */
const emailContext = (orderId: string) => `orders.payer_email/${orderId}`;

/** Capture states in which the seller does not have the money. */
const MONEY_GONE = ['REFUNDED', 'CHARGEBACK', 'DECLINED', 'FAILED'];

/**
 * The ad saved with a checkout. Checkouts opened before free placement saved a grid cell
 * (`path`) instead of a rectangle: such an ad fills its cell exactly, as the cell did.
 */
function storedAd(payload: string): PlaceAd {
  const raw = JSON.parse(payload) as PlaceAd & { path?: string };
  const { path, ...ad } = raw;
  // The rules for text may have tightened since; someone who paid still gets their ad.
  return PlaceAdSchema.parse(
    repairText({ ...ad, box: raw.box ?? { path, x: 0, y: 0, w: 1, h: 1 } }),
  );
}

/**
 * Checkout: pick and reserve a cell for the amount, open a PayPal order (create), then take
 * the money and publish the ad (capture). The amount is the buyer's choice; the cell's size
 * follows from it, and the server alone decides which cell.
 */
@Injectable()
export class OrdersService implements OnModuleInit {
  private readonly log = new Logger(OrdersService.name);

  constructor(
    @Inject(DB) private readonly db: DatabaseSync,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(PAYPAL) private readonly paypal: PayPalGateway | null,
    private readonly ads: AdsRepository,
    private readonly logos: LogoStore,
    private readonly vault: Vault,
  ) {}

  onModuleInit(): void {
    const n = this.sealEmails();
    if (n) this.log.log(`Encrypted ${n} buyer email(s) with the current key`);
  }

  /** Encrypts emails saved before there was a key, or with an older one. Answers how many. */
  sealEmails(): number {
    if (!this.vault.enabled) return 0;
    const rows = this.db
      .prepare(
        'SELECT id, payer_email FROM orders WHERE payer_email IS NOT NULL',
      )
      .all() as { id: string; payer_email: string }[];
    let sealed = 0;
    let unreadable = 0;
    transaction(this.db, () => {
      for (const { id, payer_email } of rows) {
        const email = this.vault.open(payer_email, emailContext(id));
        if (!email.ok) unreadable++;
        if (!email.ok || !email.stale) continue;
        this.db
          .prepare('UPDATE orders SET payer_email = ? WHERE id = ?')
          .run(this.vault.seal(email.text, emailContext(id)), id);
        sealed++;
      }
    });
    if (unreadable)
      this.log.error(
        `${unreadable} buyer email(s) can't be read with this DATA_KEY. Add the old key after a comma`,
      );
    // Leave no readable copy behind in free pages or the write-ahead log.
    if (sealed) this.db.exec('VACUUM; PRAGMA wal_checkpoint(TRUNCATE);');
    return sealed;
  }

  private readEmail(order: OrderRow): string | null {
    if (order.payer_email === null) return null;
    const email = this.vault.open(order.payer_email, emailContext(order.id));
    return email.ok ? email.text : null;
  }

  /**
   * Rectangles a new ad must respect near `q`: every ad (hidden ones too) and every live
   * reservation.
   */
  obstacles(q: NearbyQuery, now: Date): Obstacle[] {
    const { sql, params } = nearbyWhere(q);
    const held = this.db
      .prepare(
        `SELECT payload FROM orders WHERE status = 'pending' AND expires_at > ? AND ${sql}`,
      )
      .all(now.toISOString(), ...params) as { payload: string }[];
    const reserved = held.flatMap((o) => {
      try {
        const { box, stretched } = storedAd(o.payload);
        return [{ ...box, stretched }];
      } catch {
        return []; // a damaged record must not stop everyone else from buying
      }
    });
    return [...this.ads.obstacles(q), ...reserved];
  }

  /** Where the ad goes: there is always a spot (see findPlacement). */
  private place(req: PlaceRequest, now: Date): AdBox {
    const { sizeCents, stretched } = sizeOf(req);
    return findPlacement(
      req.point,
      sizeCents,
      req.aspect,
      (q) => this.obstacles(q, now),
      stretched,
    );
  }

  async create(
    req: PlaceRequest,
    clientKey: string | null = null,
  ): Promise<CreateOrderResult> {
    const paypal = this.requirePayPal();
    assertStorableLogo(req.ad);
    const imageUrl = await this.logos.keep(req.ad.imageUrl, clientKey);
    const now = new Date();
    if (clientKey) this.releaseOldHolds(clientKey, now);

    // Synchronous pick-and-insert: nothing else runs in between, so two buyers can't get one spot.
    const box = this.place(req, now);
    const { stretched } = sizeOf(req);
    const ad = PlaceAdSchema.parse({ ...req.ad, imageUrl, box, stretched });
    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO orders (id, path, payload, amount_cents, status, created_at, expires_at, client_key)
         VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
      )
      .run(
        id,
        box.path,
        JSON.stringify(ad),
        req.amountCents,
        now.toISOString(),
        new Date(
          now.getTime() + this.config.holdMinutes * 60_000,
        ).toISOString(),
        clientKey,
      );

    try {
      const orderId = await paypal.createOrder({
        amountCents: req.amountCents,
        description: `Ad "${ad.title}" on the board`,
        requestId: id,
      });
      this.db
        .prepare('UPDATE orders SET paypal_order_id = ? WHERE id = ?')
        .run(orderId, id);
      return { orderId, amountCents: req.amountCents, box };
    } catch (err) {
      this.db.prepare('DELETE FROM orders WHERE id = ?').run(id);
      this.log.error(
        `PayPal createOrder failed for spot in ${box.path}`,
        err as Error,
      );
      throw fail(
        HttpStatus.BAD_GATEWAY,
        'PAYPAL_UNAVAILABLE',
        'Could not reach PayPal, please try again',
      );
    }
  }

  async capture(paypalOrderId: string): Promise<AdDto> {
    const paypal = this.requirePayPal();
    const order = this.db
      .prepare('SELECT * FROM orders WHERE paypal_order_id = ?')
      .get(paypalOrderId) as OrderRow | undefined;
    if (!order)
      throw fail(HttpStatus.NOT_FOUND, 'ORDER_NOT_FOUND', 'Order not found');

    const known = this.settled(order);
    if (known) return known;

    // From here PayPal may take the money, whatever happens to us or the network: remember it,
    // so reconcile() can finish the job.
    this.setCaptureStarted(order.id, new Date());
    let result: CaptureResult;
    try {
      result = await paypal.captureOrder(paypalOrderId);
    } catch (err) {
      if (err instanceof PayPalError && err.status === 422) {
        this.setCaptureStarted(order.id, null); // refused: no money moved
        throw fail(
          HttpStatus.PAYMENT_REQUIRED,
          'NOT_APPROVED',
          'PayPal did not confirm the payment',
        );
      }
      this.log.error(
        `PayPal capture failed for order ${paypalOrderId}`,
        err as Error,
      );
      throw fail(
        HttpStatus.BAD_GATEWAY,
        'PAYPAL_UNAVAILABLE',
        'Could not reach PayPal, please try again',
      );
    }
    return this.settle(order.id, paypalOrderId, result);
  }

  /**
   * Finishes payments whose outcome we never learned or that PayPal was still checking: asks
   * PayPal how they stand and publishes the paid ones. Never takes money itself. Answers how
   * many it published.
   */
  async reconcile(now = new Date()): Promise<number> {
    if (!this.paypal) return 0;
    const at = (msAgo: number) => new Date(now.getTime() - msAgo).toISOString();
    const open = this.db
      .prepare(
        `SELECT * FROM orders
          WHERE status = 'pending' AND paypal_order_id IS NOT NULL AND capture_started_at BETWEEN ? AND ?
          ORDER BY capture_started_at LIMIT 100`,
      )
      .all(
        at(RECONCILE_FOR_MS),
        at(RECONCILE_AFTER_MS),
      ) as unknown as OrderRow[];
    let published = 0;
    for (const order of open) {
      try {
        const result = await this.paypal.readOrder(order.paypal_order_id!);
        this.settle(order.id, order.paypal_order_id!, result);
        published++;
      } catch (err) {
        // Not paid, or PayPal is down: settle() noted what it learned, the rest waits for next time.
        if (!(err instanceof HttpException))
          this.log.warn(
            `Could not check order ${order.paypal_order_id}: ${String(err)}`,
          );
      }
    }
    return published;
  }

  /**
   * Takes down ads whose payment was refunded or charged back since, so nobody keeps a spot
   * without paying for it. The ad is hidden, not deleted: an admin can still bring it back.
   * Answers how many it hid.
   */
  async checkRefunds(now = new Date()): Promise<number> {
    if (!this.paypal) return 0;
    const at = (msAgo: number) => new Date(now.getTime() - msAgo).toISOString();
    const due = this.db
      .prepare(
        `SELECT * FROM orders
          WHERE status = 'completed' AND capture_id IS NOT NULL AND created_at > ?
            AND coalesce(checked_at, created_at) < ?
          ORDER BY coalesce(checked_at, created_at) LIMIT 50`,
      )
      .all(
        at(REFUND_WATCH_MS),
        at(REFUND_CHECK_EVERY_MS),
      ) as unknown as OrderRow[];
    let hidden = 0;
    for (const order of due) {
      // Noted first, so one order PayPal can't answer for doesn't hold up the rest.
      this.db
        .prepare('UPDATE orders SET checked_at = ? WHERE id = ?')
        .run(now.toISOString(), order.id);
      let status: string;
      try {
        status = await this.paypal.captureStatus(order.capture_id!);
      } catch (err) {
        this.log.warn(
          `Could not check payment ${order.capture_id}: ${String(err)}`,
        );
        continue;
      }
      if (!MONEY_GONE.includes(status)) continue;
      this.takeDown(order, status);
      hidden++;
    }
    return hidden;
  }

  private takeDown(order: OrderRow, why: string): void {
    transaction(this.db, () => {
      this.db
        .prepare(`UPDATE orders SET status = 'refunded' WHERE id = ?`)
        .run(order.id);
      this.db
        .prepare('UPDATE ads SET hidden = 1 WHERE paypal_order_id = ?')
        .run(order.paypal_order_id);
    });
    this.log.warn(`Order ${order.paypal_order_id} is ${why}: ad hidden`);
  }

  /**
   * A message saying that a payment was refunded or reversed. Anyone can send one, so nothing
   * happens until PayPal confirms the signature. Messages about payments that aren't ours are
   * dropped before that, so strangers can't make us call PayPal all day.
   */
  async paymentEvent(body: unknown, message: SignedMessage): Promise<void> {
    const paypal = this.requirePayPal();
    const event = PaymentEventSchema.safeParse(body);
    if (!event.success) return;
    const { event_type, resource } = event.data;
    // The message is about the refund; the payment it belongs to is among its links.
    const ids = [
      resource.id,
      ...resource.links.flatMap((l) => CAPTURE_LINK.exec(l.href)?.[1] ?? []),
    ].slice(0, 10);
    const order = this.db
      .prepare(
        `SELECT * FROM orders WHERE status = 'completed' AND capture_id IN (${ids.map(() => '?').join(', ')})`,
      )
      .get(...ids) as OrderRow | undefined;
    if (!order) return;

    try {
      if (!(await paypal.isGenuine(message))) {
        this.log.warn(`Ignored a forged message about ${order.capture_id}`);
        return;
      }
      if (event_type === 'PAYMENT.CAPTURE.REVERSED')
        return this.takeDown(order, 'REVERSED');
      // It may be a partial refund: ask how the whole payment stands.
      const status = await paypal.captureStatus(order.capture_id!);
      if (MONEY_GONE.includes(status)) this.takeDown(order, status);
    } catch (err) {
      this.log.warn(`Could not check a PayPal message: ${String(err)}`);
      // Not a success, so PayPal sends it again later.
      throw fail(
        HttpStatus.BAD_GATEWAY,
        'PAYPAL_UNAVAILABLE',
        'Could not reach PayPal, please try again',
      );
    }
  }

  /** Deletes old checkouts that never got as far as a payment: anyone can open those for free. */
  forgetUnpaid(now = new Date()): number {
    const before = new Date(now.getTime() - UNPAID_KEPT_MS).toISOString();
    return Number(
      this.db
        .prepare(
          `DELETE FROM orders
            WHERE status = 'pending' AND capture_started_at IS NULL AND capture_id IS NULL
              AND created_at < ? AND expires_at < ?`,
        )
        .run(before, before).changes,
    );
  }

  /** The answer for an order that is already finished, or null while it is open. */
  private settled(order: OrderRow): AdDto | null {
    switch (order.status) {
      case 'completed': {
        // A retry, or a second tab: answer the same way again.
        const ad = this.ads.byOrder(order.paypal_order_id!);
        if (ad) return ad;
        // Removed by an admin since. One payment publishes one ad, once.
        throw this.adRemoved();
      }
      case 'refunded':
        throw this.adRemoved();
      case 'review':
        throw this.amountMismatch();
      case 'paid_conflict':
        throw this.paidConflict();
      case 'pending':
        return null;
    }
  }

  /** Acts on what PayPal said about an order: publishes the ad only for the full amount, once. */
  private settle(
    id: string,
    paypalOrderId: string,
    result: CaptureResult,
  ): AdDto {
    // Read again: another capture of this order may have finished while we waited on PayPal.
    const order = this.orderById(id)!;
    const known = this.settled(order);
    if (known) return known;

    if (result.status === 'PENDING')
      throw fail(
        HttpStatus.PAYMENT_REQUIRED,
        'PAYMENT_PENDING',
        'PayPal is still checking the payment. The ad appears by itself once it clears',
      );
    if (result.status !== 'COMPLETED') {
      this.setCaptureStarted(id, null);
      throw fail(
        HttpStatus.PAYMENT_REQUIRED,
        'PAYMENT_INCOMPLETE',
        `The payment did not complete (${result.status})`,
      );
    }
    if (
      result.amountCents !== order.amount_cents ||
      result.currency !== CURRENCY
    ) {
      // Should not happen: we set the amount ourselves. Show it to the admin for a manual look.
      this.log.error(
        `Amount mismatch on ${paypalOrderId}: expected ${order.amount_cents} ${CURRENCY}, got ${result.amountCents} ${result.currency}`,
      );
      this.finish(id, 'review', result);
      throw this.amountMismatch();
    }

    const ad = storedAd(order.payload);
    // Paid means published: an ad may go over others, so a spot can never be lost meanwhile.
    // Both writes or neither, so a crash can't leave a published ad with an unpaid order.
    transaction(this.db, () => {
      if (!this.ads.byOrder(paypalOrderId))
        this.ads.insert(ad, order.amount_cents, paypalOrderId);
      this.finish(id, 'completed', result);
    });
    this.log.log(
      `Placed "${ad.title}" in ${ad.box.path} for ${formatUsd(order.amount_cents)}`,
    );
    return this.ads.byOrder(paypalOrderId)!;
  }

  private finish(
    id: string,
    status: 'completed' | 'review',
    result: CaptureResult,
  ): void {
    this.db
      .prepare(
        `UPDATE orders SET status = ?, capture_id = ?, payer_email = ? WHERE id = ?`,
      )
      .run(
        status,
        result.captureId,
        result.payerEmail &&
          this.vault.seal(result.payerEmail, emailContext(id)),
        id,
      );
  }

  private setCaptureStarted(id: string, at: Date | null): void {
    this.db
      .prepare('UPDATE orders SET capture_started_at = ? WHERE id = ?')
      .run(at?.toISOString() ?? null, id);
  }

  /** Admin: put an ad on the board without payment, as if its size were paid in full. */
  async placeFree(req: PlaceRequest): Promise<AdminAdDto> {
    assertStorableLogo(req.ad);
    const imageUrl = await this.logos.keep(req.ad.imageUrl, null);
    const amountCents = sizeOf(req).sizeCents;
    const box = this.place(
      { ...req, amountCents, sizeCents: undefined },
      new Date(),
    );
    const placed = this.ads.insert(
      PlaceAdSchema.parse({ ...req.ad, imageUrl, box }),
      0,
      null,
    );
    this.log.log(`Admin placed "${placed.title}" in ${box.path} for free`);
    return placed;
  }

  /** Admin: checkout attempts, newest first. */
  list({ status, limit, offset }: AdminOrdersQuery): Page<OrderDto> {
    const where = '(? IS NULL OR status = ?)';
    const params: SQLInputValue[] = [status ?? null, status ?? null];
    const total = (
      this.db
        .prepare(`SELECT count(*) AS n FROM orders WHERE ${where}`)
        .get(...params) as { n: number }
    ).n;
    const rows = this.db
      .prepare(
        `SELECT * FROM orders WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as unknown as OrderRow[];
    return {
      total,
      items: rows.map((r) => ({
        id: r.id,
        paypalOrderId: r.paypal_order_id,
        path: r.path as CellPath,
        title: (JSON.parse(r.payload) as { title?: string }).title ?? '',
        amountCents: r.amount_cents,
        status: r.status,
        captureId: r.capture_id,
        payerEmail: this.readEmail(r),
        createdAt: r.created_at,
        expiresAt: r.expires_at,
      })),
    };
  }

  /** Keeps a visitor's newest holds, up to the cap minus the one being made; lets the rest lapse. */
  private releaseOldHolds(clientKey: string, now: Date): void {
    this.db
      .prepare(
        `UPDATE orders SET expires_at = ?
          WHERE id IN (SELECT id FROM orders
                        WHERE client_key = ? AND status = 'pending' AND expires_at > ?
                        ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?)`,
      )
      .run(
        now.toISOString(),
        clientKey,
        now.toISOString(),
        MAX_PENDING_PER_CLIENT - 1,
      );
  }

  private orderById(id: string): OrderRow | undefined {
    return this.db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as
      OrderRow | undefined;
  }

  private requirePayPal(): PayPalGateway {
    if (!this.paypal) {
      throw fail(
        HttpStatus.SERVICE_UNAVAILABLE,
        'PAYMENTS_OFF',
        'PayPal payments are not set up on the server',
      );
    }
    return this.paypal;
  }

  private adRemoved() {
    return fail(
      HttpStatus.GONE,
      'AD_REMOVED',
      'This ad was removed from the board',
    );
  }

  private amountMismatch() {
    return fail(
      HttpStatus.PAYMENT_REQUIRED,
      'AMOUNT_MISMATCH',
      'The paid amount does not match the order',
    );
  }

  private paidConflict() {
    return fail(
      HttpStatus.CONFLICT,
      'PAID_CONFLICT',
      'The payment went through, but another ad took the spot first. We will refund you.',
    );
  }
}
