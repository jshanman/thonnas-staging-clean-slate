import { ApiProperty } from '@nestjs/swagger';
// @intent Remove unused Matches validator to satisfy lint checks
import { IsString, MinLength } from 'class-validator';

export class ChangePasswordDto {
  @ApiProperty({
    description: 'Current password of the user',
    minLength: 8,
    example: 'Password1!',
  })
  @IsString()
  @MinLength(8, { message: 'Current password must be at least 8 characters long' })
  currentPassword!: string;

  @ApiProperty({
    description: 'New password for the user',
    minLength: 8,
    example: 'NewPassword1!',
  })
  @IsString()
  @MinLength(8, { message: 'New password must be at least 8 characters long' })
  newPassword!: string;
}

