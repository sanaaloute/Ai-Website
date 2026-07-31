import { IsString, IsOptional, IsBoolean, IsArray, IsObject, ValidateIf } from 'class-validator';
import { PromptContent } from '@/types';

export class AgentStreamDto {
  @IsString()
  sandboxId: string;

  @IsOptional()
  @IsString()
  idempotencyKey?: string;

  // Required unless the legacy raw-prompt path is used (the controller creates
  // an ephemeral session from `prompt` when no sessionId is given).
  @ValidateIf((o: AgentStreamDto) => o.prompt === undefined)
  @IsString()
  sessionId?: string;

  // String or text/image_url parts array — shape is validated in the
  // controller (validatePrompt), which accepts both legacy forms.
  @IsOptional()
  prompt?: PromptContent;

  @IsOptional()
  @IsString()
  projectId?: string;

  @IsOptional()
  @IsString()
  threadId?: string;

  @IsOptional()
  @IsBoolean()
  resume?: boolean;

  @IsOptional()
  @IsArray()
  chatHistory?: Array<{ role: string; content: string }>;

  @IsOptional()
  @IsObject()
  resumeReview?: {
    issues: string[];
    todos?: Array<{ id: string; content: string; status: string }>;
  };
}
