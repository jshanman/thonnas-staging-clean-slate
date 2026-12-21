import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, IsBoolean, IsArray } from 'class-validator';

/**
 * DTO for admin to update any user field
 * Includes sensitive fields that only admins can modify
 */
export class AdminUpdateUserDto {
  @ApiProperty({ required: false, description: 'User first name' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @ApiProperty({
    required: false,
    description: 'Identity role keys written to roles.user; JWT roles are all inner keys',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  roles?: string[];

  @ApiProperty({ required: false, description: 'Email verification status' })
  @IsOptional()
  @IsBoolean()
  isEmailVerified?: boolean;
}


