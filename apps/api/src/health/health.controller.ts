import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import Redis from 'ioredis';
import { Public } from '../common/decorators';
import { DbService } from '../db/db.service';
import { REDIS } from '../redis/redis.module';

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly db: DbService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  @Get()
  @ApiOkResponse({ description: 'API, PostgreSQL and Redis are reachable' })
  async check() {
    const [db, redis] = await Promise.all([
      this.db.pool
        .query('SELECT 1')
        .then(() => 'ok' as const)
        .catch(() => 'down' as const),
      this.redis
        .ping()
        .then((r) => (r === 'PONG' ? ('ok' as const) : ('down' as const)))
        .catch(() => 'down' as const),
    ]);
    const body = { status: db === 'ok' && redis === 'ok' ? 'ok' : 'degraded', db, redis };
    if (body.status !== 'ok') throw new ServiceUnavailableException(body);
    return body;
  }
}
