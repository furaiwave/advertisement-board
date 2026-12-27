import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Error body the web app understands: `code` is translated there (apps/web/src/lib/i18n.ts),
 * `message` is the English fallback.
 */
export const fail = (
  status: HttpStatus,
  code: string,
  message: string,
): HttpException => new HttpException({ code, message }, status);
