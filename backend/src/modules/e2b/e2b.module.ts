import { Module } from '@nestjs/common';
import { E2BController } from './e2b.controller';

@Module({
  controllers: [E2BController],
})
export class E2BModule {}
