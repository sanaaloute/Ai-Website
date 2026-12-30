import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { LocalAuthService } from './local-auth.service';

@Module({
  controllers: [AuthController],
  providers: [LocalAuthService],
  exports: [LocalAuthService],
})
export class AuthModule {}
