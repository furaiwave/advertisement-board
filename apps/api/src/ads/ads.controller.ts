import { Controller, Get, Query } from '@nestjs/common';
import { parseOr400 } from '../common/parse';
import { AdsQuerySchema, AdsSearchSchema, type AdDto } from '../shared';
import { AdsRepository } from './ads.repository';

@Controller('ads')
export class AdsController {
  constructor(private readonly ads: AdsRepository) {}

  @Get()
  list(@Query() query: unknown): AdDto[] {
    const { under, depth } = parseOr400(AdsQuerySchema, query);
    return this.ads.list(under, depth);
  }

  @Get('search')
  search(@Query() query: unknown): AdDto[] {
    return this.ads.search(parseOr400(AdsSearchSchema, query));
  }
}
