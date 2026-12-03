import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Job, Worker } from 'bullmq';
import { AssistGenerator } from './assist/assist.generator';
import { redisOptionsFromUrl } from './config/env';
import { KbIngestService } from './kb/kb-ingest.service';
import { AI_QUEUE, AiJob, AiJobData } from './queues';
import { WorkerModule } from './worker.module';

/**
 * Background worker for slow AI work: KB embeddings, ticket summaries and suggested replies.
 * Runs as its own container from the same image as the API.
 */
async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: false });
  app.enableShutdownHooks();
  const logger = new Logger('Worker');
  const config = app.get(ConfigService);
  const ingest = app.get(KbIngestService);
  const assist = app.get(AssistGenerator);

  const handle = async (job: Job<AiJobData>): Promise<unknown> => {
    switch (job.name) {
      case AiJob.EmbedArticle:
        if (!job.data.articleId) throw new Error('articleId missing');
        return ingest.embedArticle(job.data.tenantId, job.data.articleId, job.data.version);
      case AiJob.SummarizeTicket:
      case AiJob.SuggestReply:
        if (!job.data.ticketId) throw new Error('ticketId missing');
        return assist.generate(
          job.data.tenantId,
          job.data.ticketId,
          job.name === AiJob.SummarizeTicket ? 'summary' : 'reply',
          job.data.requestedBy,
        );
      default:
        throw new Error(`unknown job ${job.name}`);
    }
  };

  const worker = new Worker<AiJobData>(AI_QUEUE, handle, {
    connection: redisOptionsFromUrl(config.getOrThrow<string>('REDIS_URL')),
    concurrency: 5,
  });
  worker.on('ready', () => logger.log(`listening on queue "${AI_QUEUE}"`));
  worker.on('completed', (job, result) =>
    logger.log(`job ${job.name} #${job.id} done: ${JSON.stringify(result)}`),
  );
  worker.on('failed', (job, err) =>
    logger.error(`job ${job?.name} #${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`),
  );

  const shutdown = async () => {
    logger.log('shutting down');
    await worker.close();
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
