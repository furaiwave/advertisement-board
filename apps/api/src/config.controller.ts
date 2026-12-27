import { Controller, Get, Inject } from '@nestjs/common';
import { CONFIG, type AppConfig } from './config';
import type { PublicConfig } from './shared';

@Controller('config')
export class ConfigController {
  constructor(@Inject(CONFIG) private readonly config: AppConfig) {}

  /** The public half of the config: the PayPal client id is meant for the browser, the secret is not. */
  @Get()
  get(): PublicConfig {
    const { paypal } = this.config;
    return {
      paypal: paypal
        ? { clientId: paypal.clientId, environment: paypal.environment }
        : null,
    };
  }
}
