import { IsEmail, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ForgotPasswordDto {
  @ApiProperty({
    example: 'user@example.com',
    description: 'Email address for password reset'
  })
  @IsEmail()
  @IsNotEmpty()
  email!: string;

  @ApiProperty({
    example: 'en',
    description: 'User locale for email content (e.g., "en", "es", "fr")',
    required: false,
    default: 'en'
  })
  @IsOptional()
  @IsString()
  locale?: string;
}

