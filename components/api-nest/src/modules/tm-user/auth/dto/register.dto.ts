import { IsEmail, IsNotEmpty, IsString, MinLength, MaxLength, Matches, IsBoolean, Equals, IsOptional } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class RegisterDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail()
  @IsNotEmpty()
  // @intent Tombstone addresses (deleted-<id>@deleted.invalid) belong to deleted users, so nobody may register one
  @Matches(/^(?!.*@deleted\.invalid$)/i, { message: 'email must be an email' })
  email!: string;

  @ApiProperty({ example: 'John', required: false })
  @IsString()
  @IsOptional()
  firstName?: string;

  @ApiProperty({ example: 'Password123!' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]/, {
    message: 'Password must contain at least one uppercase letter, one lowercase letter, one number, and one special character',
  })
  password!: string;

  @ApiProperty({ example: 'Password123!' })
  @IsString()
  @IsNotEmpty()
  confirmPassword!: string;

  @ApiProperty({ example: true, description: 'User must accept terms and conditions' })
  @IsBoolean()
  @Equals(true, { message: 'You must accept the terms and conditions' })
  termsAccepted!: boolean;
}

