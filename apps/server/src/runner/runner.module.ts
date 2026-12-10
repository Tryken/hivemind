import { Module } from '@nestjs/common';
import { RunnerController } from './runner.controller';
import { TokenService } from './token.service';

@Module({
  controllers: [RunnerController],
  providers: [TokenService],
  exports: [TokenService],
})
export class RunnerModule {}
