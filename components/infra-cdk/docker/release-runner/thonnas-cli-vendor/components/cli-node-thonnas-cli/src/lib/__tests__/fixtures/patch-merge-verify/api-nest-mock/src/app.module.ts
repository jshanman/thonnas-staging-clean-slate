import { Module } from '@nestjs/common';
import { TmUserModule } from './modules/tm-user/tm-user.module';
import { TmSignozModule } from './modules/tm-signoz/tm-signoz.module';

@Module({
  imports: [
    TmUserModule,
    TmSignozModule,
  ],
})
export class AppModule {}

