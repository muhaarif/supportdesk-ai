import { Module } from '@nestjs/common';
import { KbSearchService } from './kb-search.service';
import { KbController } from './kb.controller';
import { KbService } from './kb.service';

@Module({
  controllers: [KbController],
  providers: [KbService, KbSearchService],
  exports: [KbSearchService],
})
export class KbModule {}
