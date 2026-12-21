import { Injectable } from '@nestjs/common';
import type { ThonnasEmail, ThonnasEmailSendOptions } from '@thonnas/contracts';

// @intent Default silent ThonnasEmail until IMPL import targets mailer wiring
@Injectable()
export class NoopEmailThonnasAdapter implements ThonnasEmail {
  async sendEmail(_options: ThonnasEmailSendOptions): Promise<void> {
    return;
  }
}

