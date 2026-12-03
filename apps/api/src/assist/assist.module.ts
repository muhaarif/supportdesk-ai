import { Module } from '@nestjs/common';
import { AssistController } from './assist.controller';
import { AssistService } from './assist.service';

@Module({
  controllers: [AssistController],
  providers: [AssistService],
})
export class AssistModule {}
