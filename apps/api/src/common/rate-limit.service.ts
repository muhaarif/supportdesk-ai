import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';

/** Fixed-window rate limiter backed by Redis (shared by every API instance). */
@Injectable()
export class RateLimitService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Counts one attempt for `key`; throws 429 once `limit` is exceeded within `windowSec`. */
  async consume(key: string, limit: number, windowSec: number): Promise<void> {
    const k = `rl:${key}`;
    const count = await this.redis.incr(k);
    if (count === 1) await this.redis.expire(k, windowSec);
    if (count > limit) {
      const ttl = await this.redis.ttl(k);
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          code: 'RATE_LIMITED',
          message: `Too many attempts. Try again in ${Math.max(ttl, 1)} seconds.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async reset(key: string): Promise<void> {
    await this.redis.del(`rl:${key}`);
  }
}
