import { Global, Module } from '@nestjs/common';
import config from 'config';
import { ConfigThonnasService } from './config-thonnas.service';
import { CONFIG_THONNAS_PACKAGE } from './config-thonnas.tokens';

@Global()
@Module({
  providers: [
    {
      provide: CONFIG_THONNAS_PACKAGE,
      useValue: config,
    },
    ConfigThonnasService,
  ],
  exports: [ConfigThonnasService],
})
export class ConfigThonnasModule {}

