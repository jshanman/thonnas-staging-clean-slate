import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

// Only a sanity cap: a token of any other shape is simply unknown and answers invalid_token like any wrong token
const MAX_TOKEN_LENGTH = 256;

export class VerifyEmailDto {
  @ApiProperty({
    description: 'Verification token from the emailed link',
    example: 'k3Jt0q8Zl9Xv2Yw1Ua7Rb5Pn4Mc6Ld8Fh0Gs3Eo2Ti',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_TOKEN_LENGTH)
  token!: string;
}

