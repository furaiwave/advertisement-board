import {
  Controller,
  HttpStatus,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { clientKey } from '../common/client';
import { RATES } from '../common/rate-limit';
import { fail } from '../common/errors';
import { LOGO_MAX_BYTES, type UploadResult } from '../shared';
import { LogoStore } from './logo-store';

@Controller('uploads')
export class UploadsController {
  constructor(private readonly logos: LogoStore) {}

  /** Stores a logo (PNG, JPG, GIF, WebP, AVIF, SVG, BMP, ICO; up to LOGO_MAX_BYTES) and returns its URL. */
  @Post()
  @Throttle(RATES.upload)
  @UseInterceptors(
    // One file and nothing else: other form fields would pile up in memory.
    FileInterceptor('file', {
      limits: { fileSize: LOGO_MAX_BYTES, files: 1, fields: 0, parts: 1 },
    }),
  )
  upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() req: Request,
  ): UploadResult {
    if (!file)
      throw fail(
        HttpStatus.BAD_REQUEST,
        'UPLOAD_MISSING',
        'Choose a logo file to upload',
      );
    return { url: this.logos.save(file.buffer, clientKey(req)) };
  }
}
