import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AdminController } from './admin/admin.controller';
import { AdminGuard } from './admin/admin.guard';
import { AdminSessionController } from './admin/admin-session.controller';
import { AdminSessions } from './admin/admin.sessions';
import { AdsController } from './ads/ads.controller';
import { AdsRepository } from './ads/ads.repository';
import { DEFAULT_RATE, RateLimitGuard } from './common/rate-limit';
import { Vault } from './common/vault';
import { CONFIG, loadConfig, type AppConfig } from './config';
import { ConfigController } from './config.controller';
import { DB, openDatabase } from './db/database';
import { OrdersController } from './payments/orders.controller';
import { OrdersService } from './payments/orders.service';
import { PaymentsReconciler } from './payments/payments.reconciler';
import { HttpPayPalGateway, PAYPAL } from './payments/paypal.gateway';
import { WebhookController } from './payments/webhook.controller';
import { LogoStore } from './uploads/logo-store';
import { UploadsController } from './uploads/uploads.controller';
import { UploadsJanitor } from './uploads/uploads.janitor';

@Module({
  imports: [ThrottlerModule.forRoot([{ name: 'default', ...DEFAULT_RATE }])],
  controllers: [
    AdsController,
    OrdersController,
    WebhookController,
    ConfigController,
    UploadsController,
    AdminSessionController,
    AdminController,
  ],
  providers: [
    { provide: CONFIG, useFactory: () => loadConfig() },
    {
      provide: DB,
      inject: [CONFIG],
      useFactory: (c: AppConfig) => openDatabase(c.dbPath),
    },
    {
      provide: PAYPAL,
      inject: [CONFIG],
      useFactory: (c: AppConfig) =>
        c.paypal ? new HttpPayPalGateway(c.paypal) : null,
    },
    {
      provide: Vault,
      inject: [CONFIG],
      useFactory: (c: AppConfig) => new Vault(c.dataKeys),
    },
    AdsRepository,
    OrdersService,
    PaymentsReconciler,
    AdminSessions,
    AdminGuard,
    UploadsJanitor,
    LogoStore,
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
export class AppModule {}
