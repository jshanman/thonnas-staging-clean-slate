// Expected cleaned content (tm-example removed) — used by mock provider and assertions
import { Module } from '@nestjs/common';
import { TmUserModule } from './modules/tm-user/user.module';

@Module({
  imports: [
    TmUserModule,
  ],
})
export class AppModule {}

