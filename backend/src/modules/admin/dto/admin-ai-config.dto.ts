import { ArrayNotEmpty, IsArray, IsNotEmpty, IsString } from 'class-validator';

export class SetProviderKeyDto {
  @IsString()
  @IsNotEmpty()
  apiKey: string;
}

export class SetProviderPriorityDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  order: string[];
}

export class SetProviderModelsDto {
  @IsArray()
  @IsString({ each: true })
  models: string[];
}

export class SetRoleModelsDto {
  @IsArray()
  @IsString({ each: true })
  models: string[];
}
