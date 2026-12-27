import { BadRequestException } from '@nestjs/common';

/** Anything with zod's safeParse shape (kept structural so the shared package's zod copy fits). */
interface SafeParser<T> {
  safeParse(value: unknown):
    | { success: true; data: T }
    | {
        success: false;
        error: {
          issues: readonly { path: readonly PropertyKey[]; message: string }[];
        };
      };
}

/** Validates request input against a shared schema, or answers 400 with what was wrong. */
export function parseOr400<T>(schema: SafeParser<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new BadRequestException({
    code: 'INVALID_INPUT',
    message: 'Invalid input',
    issues: result.error.issues.map((i) => ({
      path: i.path.map(String).join('.'),
      message: i.message,
    })),
  });
}
