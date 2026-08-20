import { IsString, MinLength } from 'class-validator';

export class AdminChangePasswordDto {
  @IsString()
  current_password: string;

  @IsString()
  @MinLength(8)
  new_password: string;
}
