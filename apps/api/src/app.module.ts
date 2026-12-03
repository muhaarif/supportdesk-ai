import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AiModule } from './ai/ai.module';
import { AssistModule } from './assist/assist.module';
import { AuthModule } from './auth/auth.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { KbModule } from './kb/kb.module';
import { QueueModule } from './queue/queue.module';
import { validateEnv } from './config/env';
import { DbModule } from './db/db.module';
import { HealthModule } from './health/health.module';
import { RedisModule } from './redis/redis.module';
import { TicketsModule } from './tickets/tickets.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    DbModule,
    RedisModule,
    QueueModule,
    AiModule,
    AuthModule,
    UsersModule,
    TicketsModule,
    KbModule,
    AssistModule,
    DashboardModule,
    HealthModule,
  ],
})
export class AppModule {}
