import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AiModule } from './ai/ai.module';
import { validateEnv } from './config/env';
import { DbModule } from './db/db.module';
import { AssistGenerator } from './assist/assist.generator';
import { KbIngestService } from './kb/kb-ingest.service';
import { KbSearchService } from './kb/kb-search.service';
import { RedisModule } from './redis/redis.module';

/** Dependency graph for the background worker process (no HTTP server). */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }), DbModule, RedisModule, AiModule],
  providers: [KbIngestService, KbSearchService, AssistGenerator],
})
export class WorkerModule {}
