import { Logger } from '@nestjs/common';
import type { PayPalConfig } from '../config';

export const PAYPAL = Symbol('PAYPAL');

export interface CaptureResult {
  /** PayPal's capture status; only 'COMPLETED' means the money arrived. */
  readonly status: string;
  readonly captureId: string | null;
  readonly amountCents: number | null;
  readonly currency: string | null;
  /** The buyer's PayPal email, for the admin's payment list. */
  readonly payerEmail: string | null;
}

/** A message that claims to come from PayPal, with the headers that should prove it. */
export interface SignedMessage {
  /** The body exactly as it arrived. */
  readonly raw: string;
  readonly authAlgo: string;
  readonly certUrl: string;
  readonly transmissionId: string;
  readonly transmissionSig: string;
  readonly transmissionTime: string;
}

/** The PayPal Orders v2 calls checkout needs. Swapped for a fake in tests. */
export interface PayPalGateway {
  createOrder(input: {
    amountCents: number;
    description: string;
    requestId: string;
  }): Promise<string>;
  captureOrder(orderId: string): Promise<CaptureResult>;
  /** How the order stands now, without taking any money. */
  readOrder(orderId: string): Promise<CaptureResult>;
  /** How a payment we took stands now: COMPLETED, REFUNDED, CHARGEBACK, … */
  captureStatus(captureId: string): Promise<string>;
  /** Whether PayPal itself signed this message, for our webhook. */
  isGenuine(message: SignedMessage): Promise<boolean>;
}

export class PayPalError extends Error {
  constructor(
    readonly status: number,
    readonly issue: string | null,
    message: string,
  ) {
    super(message);
  }
}

const API_BASE = {
  sandbox: 'https://api-m.sandbox.paypal.com',
  production: 'https://api-m.paypal.com',
} as const;

export const CURRENCY = 'USD';
/** A PayPal call that takes longer counts as failed, so it can't tie up the server. */
const TIMEOUT_MS = 20_000;

const toValue = (cents: number): string => (cents / 100).toFixed(2);
const toCents = (value: string): number => Math.round(Number(value) * 100);

interface OrderBody {
  status?: string;
  payer?: { email_address?: string };
  purchase_units?: {
    payments?: {
      captures?: {
        id: string;
        status: string;
        amount: { currency_code: string; value: string };
      }[];
    };
  }[];
}

const captureOf = (body: OrderBody): CaptureResult => {
  const capture = body.purchase_units?.[0]?.payments?.captures?.[0];
  return {
    status: capture?.status ?? body.status ?? 'UNKNOWN',
    captureId: capture?.id ?? null,
    amountCents: capture ? toCents(capture.amount.value) : null,
    currency: capture?.amount.currency_code ?? null,
    payerEmail: body.payer?.email_address ?? null,
  };
};

/** Talks to PayPal's REST API with the app's client credentials. */
export class HttpPayPalGateway implements PayPalGateway {
  private readonly log = new Logger('PayPal');
  private readonly base: string;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(private readonly config: PayPalConfig) {
    this.base = API_BASE[config.environment];
  }

  async createOrder({
    amountCents,
    description,
    requestId,
  }: {
    amountCents: number;
    description: string;
    requestId: string;
  }) {
    const body = await this.call<{ id: string }>(
      'POST',
      '/v2/checkout/orders',
      requestId,
      {
        intent: 'CAPTURE',
        purchase_units: [
          {
            reference_id: requestId,
            description: description.slice(0, 127),
            amount: { currency_code: CURRENCY, value: toValue(amountCents) },
          },
        ],
      },
    );
    return body.id;
  }

  async captureOrder(orderId: string): Promise<CaptureResult> {
    try {
      return captureOf(
        await this.call<OrderBody>(
          'POST',
          `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
          `capture-${orderId}`,
          {},
        ),
      );
    } catch (err) {
      // A retry after a lost response: the money is already ours, read the existing capture.
      if (
        err instanceof PayPalError &&
        err.issue === 'ORDER_ALREADY_CAPTURED'
      ) {
        return this.readOrder(orderId);
      }
      throw err;
    }
  }

  async readOrder(orderId: string): Promise<CaptureResult> {
    return captureOf(
      await this.call<OrderBody>(
        'GET',
        `/v2/checkout/orders/${encodeURIComponent(orderId)}`,
      ),
    );
  }

  async captureStatus(captureId: string): Promise<string> {
    const { status, status_details } = await this.call<{
      status?: string;
      status_details?: { reason?: string };
    }>('GET', `/v2/payments/captures/${encodeURIComponent(captureId)}`);
    // PayPal gives a card chargeback as the reason, whatever the status says.
    if (status_details?.reason === 'CHARGEBACK') return 'CHARGEBACK';
    return status ?? 'UNKNOWN';
  }

  async isGenuine(m: SignedMessage): Promise<boolean> {
    const { webhookId } = this.config;
    if (!webhookId) return false;
    const fields = JSON.stringify({
      auth_algo: m.authAlgo,
      cert_url: m.certUrl,
      transmission_id: m.transmissionId,
      transmission_sig: m.transmissionSig,
      transmission_time: m.transmissionTime,
      webhook_id: webhookId,
    });
    // PayPal checks the signature over the bytes it sent: parsing and writing the JSON again could
    // change them. `raw` is known to be valid JSON here, so it can't break out of its place.
    const { verification_status } = await this.call<{
      verification_status?: string;
    }>(
      'POST',
      '/v1/notifications/verify-webhook-signature',
      undefined,
      `${fields.slice(0, -1)},"webhook_event":${m.raw}}`,
    );
    return verification_status === 'SUCCESS';
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000)
      return this.token.value;
    const basic = Buffer.from(
      `${this.config.clientId}:${this.config.clientSecret}`,
    ).toString('base64');
    const res = await fetch(`${this.base}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok)
      throw new PayPalError(
        res.status,
        null,
        `PayPal auth failed: ${res.status} ${await res.text()}`,
      );
    const json = (await res.json()) as {
      access_token: string;
      expires_in: number;
    };
    this.token = {
      value: json.access_token,
      expiresAt: Date.now() + json.expires_in * 1000,
    };
    return this.token.value;
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    requestId?: string,
    /** An object, or JSON that is already written out. */
    body?: object | string,
  ): Promise<T> {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${await this.accessToken()}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
        ...(requestId ? { 'PayPal-Request-Id': requestId } : {}),
      },
      body: typeof body === 'object' ? JSON.stringify(body) : body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    if (!res.ok) {
      if (res.status === 401) this.token = null; // revoked early: get a new one next time
      let issue: string | null = null;
      try {
        issue =
          (JSON.parse(text) as { details?: { issue?: string }[] }).details?.[0]
            ?.issue ?? null;
      } catch {
        /* not JSON */
      }
      this.log.warn(
        `${method} ${path} → ${res.status} ${issue ?? text.slice(0, 200)}`,
      );
      throw new PayPalError(
        res.status,
        issue,
        `PayPal ${method} ${path} failed: ${res.status}`,
      );
    }
    return JSON.parse(text) as T;
  }
}
