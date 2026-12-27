import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AdsRepository, assertStorableLogo } from '../ads/ads.repository';
import { fail } from '../common/errors';
import { parseOr400 } from '../common/parse';
import { RATES } from '../common/rate-limit';
import { OrdersService } from '../payments/orders.service';
import { LogoStore } from '../uploads/logo-store';
import {
  AdminAdEditSchema,
  AdminAdsQuerySchema,
  AdminOrdersQuerySchema,
  PlaceRequestSchema,
  type AdminAdDto,
  type OrderDto,
  type Page,
} from '../shared';
import { AdminGuard } from './admin.guard';

const notFound = () =>
  fail(HttpStatus.NOT_FOUND, 'AD_NOT_FOUND', 'Ad not found');

@Controller('admin')
@Throttle(RATES.admin)
@UseGuards(AdminGuard)
export class AdminController {
  private readonly log = new Logger(AdminController.name);

  constructor(
    private readonly ads: AdsRepository,
    private readonly orders: OrdersService,
    private readonly logos: LogoStore,
  ) {}

  /** Lets the panel check that it is still signed in. */
  @Get('session')
  session(): { ok: true } {
    return { ok: true };
  }

  @Get('ads')
  listAds(@Query() query: unknown): Page<AdminAdDto> {
    return this.ads.adminList(parseOr400(AdminAdsQuerySchema, query));
  }

  /** Place an ad without payment. The amount only decides its size. */
  @Post('ads')
  placeFree(@Body() body: unknown): Promise<AdminAdDto> {
    return this.orders.placeFree(parseOr400(PlaceRequestSchema, body));
  }

  /** Edit text, link or logo, or hide / show the ad. */
  @Patch('ads/:id')
  async editAd(
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AdminAdDto> {
    const edit = parseOr400(AdminAdEditSchema, body);
    assertStorableLogo(edit);
    const before = this.ads.adminById(id);
    if (!before) throw notFound();
    // A logo left as it was needs no new copy, even if its link has died since.
    if (edit.imageUrl !== undefined && edit.imageUrl !== before.imageUrl)
      edit.imageUrl = await this.logos.keep(edit.imageUrl, null);
    const updated = this.ads.update(id, edit);
    if (!updated) throw notFound();
    this.log.log(`Edited ad ${id}: ${Object.keys(edit).join(', ')}`);
    return updated;
  }

  /** Remove the ad for good; its spot becomes free. */
  @Delete('ads/:id')
  @HttpCode(204)
  deleteAd(@Param('id') id: string): void {
    if (!this.ads.delete(id)) throw notFound();
    this.log.log(`Deleted ad ${id}`);
  }

  @Get('orders')
  listOrders(@Query() query: unknown): Page<OrderDto> {
    return this.orders.list(parseOr400(AdminOrdersQuerySchema, query));
  }
}
