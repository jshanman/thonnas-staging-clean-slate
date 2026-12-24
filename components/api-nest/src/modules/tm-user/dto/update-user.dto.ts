import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MinLength, MaxLength } from 'class-validator';

/**
 * DTO for updating user profile information
 * Only allows updating non-sensitive fields
 * Email and password updates require dedicated endpoints
 */
export class UpdateUserDto {
  @ApiProperty({ 
    required: false, 
    description: 'User first name',
    minLength: 2,
    maxLength: 50
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  firstName?: string;
}


