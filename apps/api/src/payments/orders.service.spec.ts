import { HttpException } from '@nestjs/common';
import type { DatabaseSync } from 'node:sqlite';
import { AdsRepository } from '../ads/ads.repository';
import type { AppConfig } from '../config';
import { openDatabase } from '../db/database';
import {
  CellPathSchema,
  MAX_DEPTH,
  ROOT,
  cellXY,
  nearby,
  type AdBox,
  type AdContent,
  type CellPath,
  type PlaceRequest,
} from '../shared';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../common/vault';
import type { LogoStore } from '../uploads/logo-store';
import { OrdersService } from './orders.service';
import {
  PayPalError,
  type CaptureResult,
  type PayPalGateway,
  type SignedMessage,
} from './paypal.gateway';

/** Records what we asked PayPal for and answers captures as told. */
class FakePayPal implements PayPalGateway {
  readonly created: { amountCents: number; requestId: string }[] = [];
  captureAnswer: (orderId: string) => CaptureResult = () =>
    this.paid(this.created.at(-1)!.amountCents);
  failCreate = false;
  captures = 0;

  paid(amountCents: number): CaptureResult {
    return {
      status: 'COMPLETED',
      captureId: 'CAP-1',
      amountCents,
      currency: 'USD',
      payerEmail: 'buyer@example.com',
    };
  }

  createOrder(input: {
    amountCents: number;
    description: string;
    requestId: string;
  }): Promise<string> {
    if (this.failCreate) return Promise.reject(new Error('network down'));
    this.created.push(input);
    return Promise.resolve(`PP-${this.created.length}`);
  }

  captureOrder(orderId: string): Promise<CaptureResult> {
    this.captures++;
    return Promise.resolve(this.captureAnswer(orderId));
  }

  captureState = 'COMPLETED';
  captureStatus(): Promise<string> {
    return Promise.resolve(this.captureState);
  }

  genuine: boolean | Error = true;
  asked = 0;
  isGenuine(): Promise<boolean> {
    this.asked++;
    return this.genuine instanceof Error
      ? Promise.reject(this.genuine)
      : Promise.resolve(this.genuine);
  }

  readAnswer: () => CaptureResult = () => this.paid(200);
  readOrder(): Promise<CaptureResult> {
    return Promise.resolve(this.readAnswer());
  }
}

const config: AppConfig = {
  host: undefined,
  adminTotpSecret: null,
  dataKeys: [],
  port: 0,
  dbPath: ':memory:',
  paypal: null,
  holdMinutes: 30,
  adminToken: null,
  uploadsDir: 'unused',
  uploadsMaxBytes: 1e9,
  trustProxy: false,
};

/** Copies every link to the same place; `gone` stands for a logo that can't be had. */
const COPY = '/api/uploads/00000000-0000-4000-8000-000000000000.png';
const logos = {
  keep: (url: string) =>
    url.includes('gone')
      ? Promise.reject(new HttpException({ code: 'LOGO_LINK' }, 422))
      : Promise.resolve(COPY),
} as unknown as LogoStore;

const vault = new Vault([Buffer.alloc(32, 7)]);

const content = (title = 'Acme'): AdContent => ({
  title,
  description: '',
  imageUrl: 'https://example.com/logo.png',
  linkUrl: 'https://example.com',
});

/** A click at the centre of the given cell. */
const pointIn = (cell: string): CellPath =>
  CellPathSchema.parse(`${cell}3`.padEnd(MAX_DEPTH, '0'));
const req = (
  cell: string,
  amountCents: number,
  title = 'Acme',
  aspect = 1,
): PlaceRequest => ({
  ad: content(title),
  point: pointIn(cell),
  amountCents,
  aspect,
});

/** A box in fractions of the whole board (fine for tests: these boxes are shallow). */
const onBoard = (b: AdBox) => {
  const n = 2 ** b.path.length;
  const { x, y } = cellXY(b.path);
  return {
    x0: (x + b.x) / n,
    y0: (y + b.y) / n,
    x1: (x + b.x + b.w) / n,
    y1: (y + b.y + b.h) / n,
  };
};
type R = ReturnType<typeof onBoard>;
const width = (r: R) => r.x1 - r.x0;
const height = (r: R) => r.y1 - r.y0;
const overlap = (a: R, b: R) =>
  a.x0 < b.x1 - 1e-12 &&
  b.x0 < a.x1 - 1e-12 &&
  a.y0 < b.y1 - 1e-12 &&
  b.y0 < a.y1 - 1e-12;
const inside = (a: R, b: R) =>
  a.x0 >= b.x0 && a.y0 >= b.y0 && a.x1 <= b.x1 && a.y1 <= b.y1;
const centre = (r: R) => [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2];

const status = async (
  p: Promise<unknown> | (() => unknown),
): Promise<number> => {
  try {
    await (typeof p === 'function' ? p() : p);
    return 200;
  } catch (err) {
    if (err instanceof HttpException) return err.getStatus();
    throw err;
  }
};

describe('OrdersService', () => {
  let db: DatabaseSync;
  let paypal: FakePayPal;
  let ads: AdsRepository;
  let orders: OrdersService;

  beforeEach(() => {
    db = openDatabase(':memory:');
    paypal = new FakePayPal();
    ads = new AdsRepository(db);
    orders = new OrdersService(db, config, paypal, ads, logos, vault);
  });

  afterEach(() => db.close());

  it('charges exactly the amount the buyer chose, and gives more money more area', async () => {
    const small = await orders.create(req('0000000', 200));
    const big = await orders.create(req('3', 3200)); // 16× the money: 4× wider
    expect(paypal.created.map((c) => c.amountCents)).toEqual([200, 3200]);
    expect(width(onBoard(small.box))).toBeCloseTo(1 / 128, 12);
    expect(width(onBoard(big.box)) / width(onBoard(small.box))).toBeCloseTo(
      4,
      9,
    );
  });

  it("puts the ad exactly where the buyer clicked, in the logo's proportions", async () => {
    const { box } = await orders.create(req('0123012', 200, 'Wide', 3));
    const r = onBoard(box);
    const [cx, cy] = centre(r);
    const click = onBoard({ path: pointIn('0123012'), x: 0, y: 0, w: 1, h: 1 });
    expect(cx).toBeCloseTo(click.x0, 9);
    expect(cy).toBeCloseTo(click.y0, 9);
    expect(width(r) / height(r)).toBeCloseTo(3, 9);
  });

  it('publishes the ad only after the payment is captured', async () => {
    const { orderId, box } = await orders.create(req('0123012', 200));
    expect(ads.list(ROOT, 12)).toHaveLength(0);

    const placed = await orders.capture(orderId);
    expect(placed.box).toEqual(box);
    expect(ads.list(ROOT, 12)).toHaveLength(1);
    expect(orders.list({ limit: 10, offset: 0 }).items[0]).toMatchObject({
      status: 'completed',
      payerEmail: 'buyer@example.com',
      amountCents: 200,
    });
  });

  it('answers the same ad again when capture is retried', async () => {
    const { orderId } = await orders.create(req('0123012', 200));
    const first = await orders.capture(orderId);
    paypal.captureAnswer = () => {
      throw new Error('must not call PayPal again');
    };
    expect((await orders.capture(orderId)).id).toBe(first.id);
  });

  it('puts a $2 ad clicked onto a taken spot right next to it, full size', async () => {
    const first = onBoard((await orders.create(req('0123012', 200))).box);
    const second = onBoard(
      (await orders.create(req('0123012', 200, 'Other'))).box,
    );
    expect(overlap(first, second)).toBe(false);
    expect(width(second)).toBeCloseTo(width(first), 12);
  });

  it('moves a bigger ad next to the click when the spot is taken, never over others', async () => {
    const first = onBoard((await orders.create(req('012', 3200))).box);
    const second = onBoard(
      (await orders.create(req('012', 3200, 'Other'))).box,
    );
    expect(overlap(first, second)).toBe(false);
    expect(width(second)).toBeCloseTo(width(first), 12);
    // Nearby: within a couple of ad widths of the click.
    expect(
      Math.hypot(...centre(second).map((v, i) => v - centre(first)[i])),
    ).toBeLessThan(width(first) * 2.5);
  });

  it('never covers a smaller ad with a bigger one', async () => {
    const small = await orders.create(req('0000000', 200));
    await orders.capture(small.orderId);
    const big = await orders.create(req('0000000', 3200));
    expect(overlap(onBoard(big.box), onBoard(small.box))).toBe(false);
  });

  it('always places the ad, at the full size paid for, even with no room left', async () => {
    // $8192 buys half the board's width: four of them fill it.
    const quarters: R[] = [];
    for (const q of ['0', '1', '2', '3']) {
      const { orderId, box } = await orders.create(req(q, 819_200, q));
      await orders.capture(orderId);
      quarters.push(onBoard(box));
    }
    const fifth = await orders.create(req('0', 819_200, 'Fifth'));
    expect(width(onBoard(fifth.box))).toBeCloseTo(0.5, 12);
    // A $2 ad goes right where it was clicked, on top of the big logo there.
    const tiny = onBoard((await orders.create(req('0123', 200, 'Tiny'))).box);
    const click = onBoard({ path: pointIn('0123'), x: 0, y: 0, w: 1, h: 1 });
    expect(centre(tiny)[0]).toBeCloseTo(click.x0, 9);
    expect(width(tiny)).toBeCloseTo(1 / 128, 12);
    expect(inside(tiny, quarters[0])).toBe(true);
  });

  it('frees the spot again if PayPal could not create the order', async () => {
    paypal.failCreate = true;
    expect(await status(orders.create(req('0123012', 200)))).toBe(502);
    paypal.failCreate = false;
    const again = await orders.create(req('0123012', 200));
    expect(width(onBoard(again.box))).toBeCloseTo(1 / 128, 12); // not shrunk: the spot was free
  });

  it('does not publish when the payment did not complete', async () => {
    const { orderId } = await orders.create(req('0123012', 200));
    paypal.captureAnswer = () => ({ ...paypal.paid(200), status: 'PENDING' });
    expect(await status(orders.capture(orderId))).toBe(402);
    expect(ads.list(ROOT, 12)).toHaveLength(0);
  });

  it('does not publish when PayPal reports a different amount, and shows it to the admin', async () => {
    const { orderId } = await orders.create(req('01230', 3200));
    paypal.captureAnswer = () => paypal.paid(200);
    expect(await status(orders.capture(orderId))).toBe(402);
    expect(await status(orders.capture(orderId))).toBe(402);
    expect(paypal.captures).toBe(1);
    expect(ads.list(ROOT, 12)).toHaveLength(0);
    expect(
      orders.list({ status: 'review', limit: 10, offset: 0 }).items[0]
        .captureId,
    ).toBe('CAP-1');
  });

  it('one payment publishes one ad once: replaying it cannot bring back a removed ad', async () => {
    const { orderId } = await orders.create(req('0123012', 200));
    ads.delete((await orders.capture(orderId)).id);
    expect(await status(orders.capture(orderId))).toBe(410);
    expect(paypal.captures).toBe(1);
    expect(ads.list(ROOT, 12)).toHaveLength(0);
  });

  it('recovers when the server died between publishing and marking the order paid', async () => {
    const { orderId } = await orders.create(req('0123012', 200));
    const ad = await orders.capture(orderId);
    db.prepare(`UPDATE orders SET status = 'pending'`).run();
    expect((await orders.capture(orderId)).id).toBe(ad.id);
    expect(ads.list(ROOT, 12)).toHaveLength(1);
  });

  describe('payments that finish after the buyer has gone', () => {
    const later = (min: number) => new Date(Date.now() + min * 60_000);
    const start = async (answer: () => CaptureResult) => {
      const { orderId } = await orders.create(req('0123012', 200));
      paypal.captureAnswer = answer;
      await status(orders.capture(orderId));
    };

    it('publishes once PayPal clears a pending payment', async () => {
      const pending = () => ({ ...paypal.paid(200), status: 'PENDING' });
      await start(pending);
      paypal.readAnswer = pending;
      expect(await orders.reconcile(later(5))).toBe(0);
      paypal.readAnswer = () => paypal.paid(200);
      expect(await orders.reconcile(later(10))).toBe(1);
      expect(await orders.reconcile(later(15))).toBe(0);
      expect(ads.list(ROOT, 12)).toHaveLength(1);
    });

    it('publishes when the answer to a successful capture got lost', async () => {
      await start(() => {
        throw new Error('socket hang up');
      });
      expect(await orders.reconcile(later(5))).toBe(1);
      expect(ads.list(ROOT, 12)).toHaveLength(1);
    });

    it('never publishes what was not paid', async () => {
      await start(() => {
        throw new Error('timeout');
      });
      paypal.readAnswer = () => ({
        ...paypal.paid(200),
        status: 'APPROVED',
        captureId: null,
      });
      expect(await orders.reconcile(later(5))).toBe(0);
      paypal.readAnswer = () => paypal.paid(200);
      expect(await orders.reconcile(later(10))).toBe(0); // settled as unpaid: not asked again
      await start(() => {
        throw new PayPalError(422, 'ORDER_NOT_APPROVED', 'no');
      });
      expect(await orders.reconcile(later(20))).toBe(0);
      expect(ads.list(ROOT, 12)).toHaveLength(0);
    });
  });

  describe('a big logo for a small price', () => {
    it('gives the size asked for and charges only the amount', async () => {
      const { orderId, box } = await orders.create({
        ...req('0', 200),
        sizeCents: 819_200,
      });
      expect(paypal.created[0].amountCents).toBe(200);
      expect(width(onBoard(box))).toBeCloseTo(0.5, 12);
      expect(await orders.capture(orderId)).toMatchObject({ stretched: true });
    });

    it('never holds a spot against a full-price ad', async () => {
      await orders.create({ ...req('0', 200), sizeCents: 819_200 }); // unpaid
      const paid = await orders.create({
        ...req('0', 200),
        sizeCents: 819_200,
      });
      await orders.capture(paid.orderId);
      const full = await orders.create(req('0', 819_200, 'Full price'));
      expect(centre(onBoard(full.box))[0]).toBeCloseTo(0.25, 9);
      expect(centre(onBoard(full.box))[1]).toBeCloseTo(0.25, 9);
    });

    it('is not stretched when the amount already buys the size', async () => {
      const { orderId } = await orders.create({
        ...req('0', 3200),
        sizeCents: 200,
      });
      paypal.captureAnswer = () => paypal.paid(3200);
      const ad = await orders.capture(orderId);
      expect(ad.stretched).toBe(false);
      expect(width(onBoard(ad.box))).toBeCloseTo(4 / 128, 12);
    });
  });

  it('still works when stored records break the rules', async () => {
    const one = await orders.create(req('0123012', 200));
    db.prepare(
      `UPDATE orders SET payload = json_set(payload, '$.title', ?)`,
    ).run('\u200b');
    // Paid under older rules: published all the same.
    expect((await orders.capture(one.orderId)).title).toBe('—');
    db.prepare('UPDATE ads SET title = ?').run('A\u202eB');
    expect(ads.list(ROOT, 12).map((a) => a.title)).toEqual(['AB']);

    // Beyond repair: left out, and everything else goes on.
    const two = await orders.create(req('3123012', 200));
    db.prepare(
      `UPDATE orders SET payload = '{}' WHERE status = 'pending'`,
    ).run();
    db.prepare(`UPDATE ads SET link_url = 'javascript:alert(1)'`).run();
    await orders.capture((await orders.create(req('3123012', 200))).orderId);
    expect(ads.list(ROOT, 12)).toHaveLength(1);
    expect(
      ads.adminList({ q: '', status: 'all', limit: 50, offset: 0 }).items,
    ).toHaveLength(1);
    expect(two.orderId).toBeTruthy();
  });

  describe('messages from PayPal', () => {
    const message = {} as SignedMessage;
    const event = (type: string, capture = 'CAP-1') => ({
      event_type: `PAYMENT.CAPTURE.${type}`,
      resource: {
        id: 'REFUND-9',
        links: [
          { rel: 'self', href: 'https://api.paypal.com/v2/payments/refunds/9' },
          {
            rel: 'up',
            href: `https://api.paypal.com/v2/payments/captures/${capture}`,
          },
        ],
      },
    });
    const shown = () => ads.list(ROOT, 12).length;
    beforeEach(async () => {
      await orders.capture((await orders.create(req('0123012', 200))).orderId);
    });

    it('takes the ad down at once when a payment is reversed', async () => {
      await orders.paymentEvent(event('REVERSED'), message);
      expect(shown()).toBe(0);
      await orders.paymentEvent(event('REVERSED'), message); // sent twice
      expect(paypal.asked).toBe(1);
    });

    it('does nothing for a forged message', async () => {
      paypal.genuine = false;
      await orders.paymentEvent(event('REVERSED'), message);
      expect(paypal.asked).toBe(1);
      expect(shown()).toBe(1);
    });

    it('does not even ask PayPal about payments that are not ours', async () => {
      const junk = [
        null,
        [],
        {},
        'x',
        event('COMPLETED'),
        event('REVERSED', 'X'),
      ];
      for (const body of junk) await orders.paymentEvent(body, message);
      expect(paypal.asked).toBe(0);
      expect(shown()).toBe(1);
    });

    it('keeps the ad after a partial refund, not after a full one', async () => {
      paypal.captureState = 'PARTIALLY_REFUNDED';
      await orders.paymentEvent(event('REFUNDED'), message);
      expect(shown()).toBe(1);
      paypal.captureState = 'REFUNDED';
      await orders.paymentEvent(event('REFUNDED'), message);
      expect(shown()).toBe(0);
    });

    it('asks PayPal to send it again when the check fails', async () => {
      paypal.genuine = new Error('network down');
      expect(
        await status(orders.paymentEvent(event('REVERSED'), message)),
      ).toBe(502);
      expect(shown()).toBe(1);
    });
  });

  it('leaves no readable email in the database file, old ones included', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vault-'));
    const path = join(dir, 'board.sqlite');
    const file = openDatabase(path);
    const service = (v: Vault) =>
      new OrdersService(
        file,
        config,
        paypal,
        new AdsRepository(file),
        logos,
        v,
      );
    const onDisk = () =>
      ['', '-wal'].some((end) =>
        readFileSync(path + end).includes('buyer@example.com'),
      );
    const seen = (s: OrdersService) =>
      s.list({ limit: 1, offset: 0 }).items[0].payerEmail;
    try {
      const plain = service(new Vault([]));
      await plain.capture((await plain.create(req('0123012', 200))).orderId);
      expect(onDisk()).toBe(true);
      // Orders deleted before we wiped deleted data: their bytes are still in the file.
      file.exec(`
        PRAGMA secure_delete = OFF;
        WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500)
        INSERT INTO orders (id, path, payload, amount_cents, status, created_at, expires_at, payer_email)
          SELECT 'gone-' || i, '1', '{}', 200, 'pending', '2026', '2026', 'buyer@example.com' FROM n;
        DELETE FROM orders WHERE id LIKE 'gone-%';
        PRAGMA secure_delete = ON;`);

      const sealed = service(vault);
      expect(sealed.sealEmails()).toBe(1);
      expect(sealed.sealEmails()).toBe(0);
      expect(onDisk()).toBe(false);
      expect(seen(sealed)).toBe('buyer@example.com');
      expect(seen(plain)).toBeNull(); // no key, no email

      // A new key takes over from the old one; a wrong one destroys nothing.
      const K = Buffer.alloc(32, 8);
      expect(service(new Vault([K])).sealEmails()).toBe(0);
      expect(service(new Vault([K, Buffer.alloc(32, 7)])).sealEmails()).toBe(1);
      expect(seen(service(new Vault([K])))).toBe('buyer@example.com');
      expect(seen(sealed)).toBeNull();
    } finally {
      file.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('forgets old checkouts nobody paid, and only those', async () => {
    const paid = await orders.create(req('0123012', 200));
    await orders.capture(paid.orderId);
    const checking = await orders.create(req('1123012', 200));
    db.prepare(
      `UPDATE orders SET capture_started_at = '2026-01-01T00:00:00.000Z' WHERE paypal_order_id = ?`,
    ).run(checking.orderId);
    await orders.create(req('2123012', 200));
    expect(orders.forgetUnpaid()).toBe(0);
    expect(orders.forgetUnpaid(new Date(Date.now() + 40 * 86_400_000))).toBe(1);
    expect(orders.list({ limit: 9, offset: 0 }).total).toBe(2);
  });

  it('publishes our copy of a linked logo, not the link', async () => {
    const { orderId } = await orders.create(req('0123012', 200));
    expect((await orders.capture(orderId)).imageUrl).toBe(COPY);
  });

  it('takes an ad down when its payment is refunded, for good', async () => {
    const { orderId } = await orders.create(req('0123012', 200));
    await orders.capture(orderId);
    const day = (n: number) => new Date(Date.now() + n * 25 * 60 * 60_000);
    expect(await orders.checkRefunds(day(1))).toBe(0);
    paypal.captureState = 'REFUNDED';
    expect(await orders.checkRefunds(day(1))).toBe(0); // looked already today
    expect(await orders.checkRefunds(day(2))).toBe(1);
    expect(ads.list(ROOT, 12)).toHaveLength(0);
    expect(orders.list({ limit: 1, offset: 0 }).items[0].status).toBe(
      'refunded',
    );
    expect(await status(orders.capture(orderId))).toBe(410);
    expect(await orders.checkRefunds(day(4))).toBe(0);
  });

  it('does not take money for an ad whose logo cannot be had', async () => {
    const r = req('0123012', 200);
    const imageUrl = 'https://example.com/gone.png';
    expect(
      await status(orders.create({ ...r, ad: { ...r.ad, imageUrl } })),
    ).toBe(422);
    expect(paypal.created).toHaveLength(0);
  });

  it('maps a PayPal 422 (buyer did not approve) to 402', async () => {
    const { orderId } = await orders.create(req('0123012', 200));
    paypal.captureAnswer = () => {
      throw new PayPalError(422, 'ORDER_NOT_APPROVED', 'not approved');
    };
    expect(await status(orders.capture(orderId))).toBe(402);
  });

  it('refuses inline (data:) logos: those are for the demo only', async () => {
    const r = req('0123012', 200);
    expect(
      await status(
        orders.create({
          ...r,
          ad: { ...r.ad, imageUrl: 'data:image/png;base64,AAAA' },
        }),
      ),
    ).toBe(400);
  });

  it('lets one visitor hold only a few spots at once, releasing their oldest', async () => {
    const first = await orders.create(req('0', 819_200), 'visitor-a');
    for (const q of ['1', '2', '3'])
      await orders.create(req(q, 819_200, q), 'visitor-a');
    // The fourth hold released the first: its quarter is free for someone else.
    const other = await orders.create(req('0', 819_200, 'Other'), 'visitor-b');
    expect(other.box).toEqual(first.box);
  });

  it('publishes a paid ad even if others were placed there while its hold had lapsed', async () => {
    const big = await orders.create(req('0', 819_200));
    db.prepare(
      `UPDATE orders SET expires_at = '2000-01-01T00:00:00.000Z'`,
    ).run();
    const small = await orders.create(req('0123012', 200, 'Small'));
    await orders.capture(small.orderId);

    paypal.captureAnswer = () => paypal.paid(819_200);
    expect((await orders.capture(big.orderId)).box).toEqual(big.box);
    expect(
      ads
        .list(ROOT, 12)
        .map((a) => a.title)
        .sort(),
    ).toEqual(['Acme', 'Small']);
  });

  it('still completes a checkout opened before free placement (saved as a grid cell)', async () => {
    const { orderId } = await orders.create(req('0123012', 200));
    const old = { ...content(), path: '0123012' };
    db.prepare('UPDATE orders SET payload = ?').run(JSON.stringify(old));
    const placed = await orders.capture(orderId);
    expect(placed.box).toEqual({ path: '0123012', x: 0, y: 0, w: 1, h: 1 });
  });

  it('answers a capture that raced another one with the same ad', async () => {
    const { orderId } = await orders.create(req('0123012', 200));
    const [a, b] = await Promise.all([
      orders.capture(orderId),
      orders.capture(orderId),
    ]);
    expect(a.id).toBe(b.id);
  });

  it('is switched off without PayPal keys', async () => {
    const off = new OrdersService(db, config, null, ads, logos, vault);
    expect(await status(off.create(req('0123012', 200)))).toBe(503);
  });

  it('lets an admin place an ad for free, sized by the amount', async () => {
    const placed = await orders.placeFree(req('2', 3200));
    expect(placed).toMatchObject({ amountCents: 0, hidden: false });
    expect(width(onBoard(placed.box))).toBeCloseTo(4 / 128, 12);
    const bigger = await orders.placeFree({
      ...req('1', 200),
      sizeCents: 819_200,
    });
    expect(bigger).toMatchObject({ amountCents: 0, stretched: false });
    expect(width(onBoard(bigger.box))).toBeCloseTo(0.5, 12);
  });
});

describe('AdsRepository', () => {
  let db: DatabaseSync;
  let ads: AdsRepository;
  /** An ad filling the cell `path` exactly. */
  const at = (path: string, title: string, amountCents = 200) =>
    ads.insert(
      {
        ...content(title),
        box: { path: CellPathSchema.parse(path), x: 0, y: 0, w: 1, h: 1 },
        stretched: false,
      },
      amountCents,
      null,
    );
  const near = (path: string) =>
    ads.obstacles(nearby(CellPathSchema.parse(path)));

  beforeEach(() => {
    db = openDatabase(':memory:');
    ads = new AdsRepository(db);
  });
  afterEach(() => db.close());

  it('searches by name and first letter, biggest contributions first', () => {
    at('0000000', 'Acme small', 200);
    at('01', 'Acme big', 50_000);
    at('02', 'Bolt');
    at('03', '100% Juice');

    expect(ads.search({ q: 'acme', limit: 10 }).map((a) => a.title)).toEqual([
      'Acme big',
      'Acme small',
    ]);
    expect(
      ads.search({ q: '', letter: 'B', limit: 10 }).map((a) => a.title),
    ).toEqual(['Bolt']);
    expect(
      ads.search({ q: '', letter: '#', limit: 10 }).map((a) => a.title),
    ).toEqual(['100% Juice']);
    expect(ads.search({ q: '%', limit: 10 }).map((a) => a.title)).toEqual([
      '100% Juice',
    ]);
  });

  it('finds the ads near a spot: bigger ones over it, neighbours, and smaller ones inside', () => {
    at('0', 'Big');
    at('01231', 'Neighbour');
    at('0123012', 'Inside');
    at('33', 'Far');
    expect(
      near('01230')
        .map((b) => b.path)
        .sort(),
    ).toEqual(['0', '01231', '0123012'].sort());
  });

  it('hides an ad from the board and search but keeps its spot', () => {
    const ad = at('0123', 'Acme');
    ads.update(ad.id, { hidden: true });
    expect(ads.list(ROOT, 12)).toHaveLength(0);
    expect(ads.search({ q: 'acme', limit: 10 })).toHaveLength(0);
    expect(near('0123')).toHaveLength(1);
    expect(
      ads
        .adminList({ q: '', status: 'hidden', limit: 10, offset: 0 })
        .items.map((a) => a.title),
    ).toEqual(['Acme']);
  });

  it('edits text and keeps the first-letter filter in step', () => {
    const ad = at('0123', 'Acme');
    ads.update(ad.id, { title: 'Zebra' });
    expect(
      ads.search({ q: '', letter: 'Z', limit: 10 }).map((a) => a.title),
    ).toEqual(['Zebra']);
  });

  it('frees the spot when an ad is deleted', () => {
    const ad = at('0123', 'Acme');
    expect(ads.delete(ad.id)).toBe(true);
    expect(near('0123')).toHaveLength(0);
    expect(ads.delete(ad.id)).toBe(false);
  });
});
