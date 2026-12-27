import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { clientKey } from '../common/client';
import { fail } from '../common/errors';
import { RATES } from '../common/rate-limit';
import { parseOr400 } from '../common/parse';
import {
  PlaceRequestSchema,
  type AdDto,
  type CreateOrderResult,
} from '../shared';
import { OrdersService } from './orders.service';

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  /** Picks and reserves a cell for the amount, and opens a PayPal order for it. */
  @Post()
  @Throttle(RATES.createOrder)
  create(
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<CreateOrderResult> {
    return this.orders.create(
      parseOr400(PlaceRequestSchema, body),
      clientKey(req),
    );
  }

  /** Called after the buyer approves in PayPal: takes the money and publishes the ad. */
  @Post(':orderId/capture')
  @HttpCode(200)
  @Throttle(RATES.capture)
  capture(@Param('orderId') orderId: string): Promise<AdDto> {
    // PayPal order ids are short and alphanumeric; anything else can't be one of ours.
    if (!/^[A-Za-z0-9-]{1,64}$/.test(orderId))
      throw fail(HttpStatus.NOT_FOUND, 'ORDER_NOT_FOUND', 'Order not found');
    return this.orders.capture(orderId);
  }
}
