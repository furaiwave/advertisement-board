import {
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { fail } from '../common/errors';
import { RATES } from '../common/rate-limit';
import { OrdersService } from './orders.service';

/** PayPal tells us here when a payment is refunded or reversed. Anyone can call it: see the service. */
@Controller('paypal/webhook')
export class WebhookController {
  constructor(private readonly orders: OrdersService) {}

  /** The answer never says whether a message was believed: that would only help someone forging one. */
  @Post()
  @HttpCode(204)
  @Throttle(RATES.webhook)
  async receive(@Req() req: RawBodyRequest<Request>): Promise<void> {
    // The signature covers the exact bytes PayPal sent, so the parsed body is not enough.
    const raw = req.rawBody?.toString('utf8');
    if (!raw)
      throw fail(HttpStatus.BAD_REQUEST, 'INVALID_INPUT', 'Expected JSON');
    const header = (name: string) => req.get(`paypal-${name}`) ?? '';
    await this.orders.paymentEvent(req.body, {
      raw,
      authAlgo: header('auth-algo'),
      certUrl: header('cert-url'),
      transmissionId: header('transmission-id'),
      transmissionSig: header('transmission-sig'),
      transmissionTime: header('transmission-time'),
    });
  }
}
