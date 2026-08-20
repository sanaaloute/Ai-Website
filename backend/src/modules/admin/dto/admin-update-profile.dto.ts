import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';

export class AdminUpdateProfileDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  full_name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;
}
