import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { OrdersService } from './orders.service';

const EVERY_MS = 5 * 60_000;

/** Keeps the board in step with PayPal: late payments go up, refunded ones come down. */
@Injectable()
export class PaymentsReconciler
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly log = new Logger(PaymentsReconciler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly orders: OrdersService) {}

  onApplicationBootstrap(): void {
    void this.run();
    this.timer = setInterval(() => void this.run(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const published = await this.orders.reconcile();
      if (published) this.log.log(`Published ${published} late payment(s)`);
      await this.orders.checkRefunds();
      this.orders.forgetUnpaid();
    } catch (err) {
      this.log.error('Checking unfinished payments failed', err as Error);
    } finally {
      this.running = false;
    }
  }
}
