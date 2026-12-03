import { Global, Inject, Module, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { redisOptionsFromUrl } from '../config/env';
import { AI_QUEUE, type AiJobData } from '../queues';

export const AI_QUEUE_TOKEN = Symbol('AI_QUEUE');

/** BullMQ producer used by the API to hand slow AI work to the worker. */
@Global()
@Module({
  providers: [
    {
      provide: AI_QUEUE_TOKEN,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new Queue<AiJobData>(AI_QUEUE, {
          connection: redisOptionsFromUrl(config.getOrThrow<string>('REDIS_URL')),
          defaultJobOptions: {
            attempts: 3,
            backoff: { type: 'exponential', delay: 2000 },
            removeOnComplete: 1000,
            removeOnFail: 1000,
          },
        }),
    },
  ],
  exports: [AI_QUEUE_TOKEN],
})
export class QueueModule implements OnModuleDestroy {
  constructor(@Inject(AI_QUEUE_TOKEN) private readonly queue: Queue) {}

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
  }
}
