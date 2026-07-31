import {
  ArrayMaxSize,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';

export class RunCommandDto {
  @IsString()
  @IsNotEmpty()
  sandboxId: string;

  @IsString()
  @Length(1, 10000)
  command: string;
}

export class WriteSandboxFileDto {
  @IsString()
  @IsNotEmpty()
  sandboxId: string;

  @IsString()
  @Length(1, 1024)
  path: string;

  @IsString()
  @Length(0, 1000000)
  content: string;
}

export class RenameSandboxFileDto {
  @IsString()
  @IsNotEmpty()
  sandboxId: string;

  @IsString()
  @Length(1, 1024)
  path: string;

  @IsString()
  @Length(1, 1024)
  newPath: string;
}

/**
 * npm package specs: `name`, `@scope/name`, optionally with a version or
 * dist-tag (`name@^1.2.3`). Anything else (spaces, shell metacharacters,
 * `npm:` aliases, URLs) is rejected because the list is interpolated into a
 * shell command.
 */
const PACKAGE_SPEC_PATTERN = /^(@[\w.-]+\/)?[\w.-]+(@[\w.~^<>=*-]+)?$/;

export class InstallPackagesDto {
  @IsString()
  @IsNotEmpty()
  sandboxId: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @Length(1, 214, { each: true })
  @Matches(PACKAGE_SPEC_PATTERN, { each: true })
  packages?: string[];
}

/** Only plain HTTPS git URLs are accepted — anything else risks shell injection. */
export const REPO_URL_PATTERN = /^https:\/\/[\w.-]+(:\d+)?\/[\w.\/-]+(\.git)?$/;

export class CloneRepoDto {
  @IsString()
  @IsNotEmpty()
  sandboxId: string;

  @IsString()
  @IsNotEmpty()
  @Matches(REPO_URL_PATTERN, { message: 'repoUrl must be a valid https git URL' })
  repoUrl: string;
}
