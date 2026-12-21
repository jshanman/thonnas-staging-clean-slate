import { Global, Module } from '@nestjs/common';
import { ThonnasContractsModule } from './thonnas/thonnas-contracts.module';

@Global()
@Module({
  imports: [ThonnasContractsModule],
  providers: [],
  exports: [],
})
export class CommonModule {}




