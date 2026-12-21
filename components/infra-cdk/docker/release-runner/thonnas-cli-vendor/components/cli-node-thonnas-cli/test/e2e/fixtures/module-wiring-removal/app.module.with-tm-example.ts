// Fixture: NestJS-style app.module with tm-example (for wiring removal e2e)
// Discovery matches files that include "tm-example"; AI should remove the module block.
import { Module } from '@nestjs/common';
import { TmExampleModule } from './modules/tm-example/example.module';
import { TmUserModule } from './modules/tm-user/user.module';

@Module({
  imports: [
    TmExampleModule,
    TmUserModule,
  ],
})
export class AppModule {}

