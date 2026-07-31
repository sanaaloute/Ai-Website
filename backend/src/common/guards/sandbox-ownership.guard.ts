import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { E2BService } from '@/lib/e2b.service';
import { RequestWithUser } from '@/types';

/**
 * Enforces that the authenticated user owns the sandbox targeted by the
 * request. Must be registered AFTER AuthGuard in @UseGuards(...) so that
 * req.user is already populated.
 *
 * Migration behavior: sandboxes created before the ownership registry was
 * rolled out have no `sandbox:owner:*` Redis entry. For those, access is
 * allowed only when the request is authenticated AND the sandbox still has a
 * live handle in this process's E2BService cache (i.e. it was created or
 * attached by this backend instance). We never fail open to anonymous
 * access, and the entry is backfilled on the next attach.
 */
@Injectable()
export class SandboxOwnershipGuard implements CanActivate {
  constructor(private readonly e2b: E2BService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestWithUser>();
    const sandboxId = this.extractSandboxId(req);

    // The request does not target a specific sandbox (e.g. snapshot saves
    // keyed by projectId only) — nothing to authorize here; AuthGuard still
    // applies.
    if (!sandboxId) return true;

    const userId = req.user?.id;
    if (!userId) {
      throw new UnauthorizedException({ success: false, error: 'Unauthorized' });
    }

    const owner = await this.e2b.getSandboxOwner(sandboxId);
    if (owner) {
      if (owner !== userId) {
        throw new ForbiddenException({ success: false, error: 'You do not have access to this sandbox' });
      }
      return true;
    }

    // Migration fallback (see class comment).
    if (await this.e2b.hasLocalSandbox(sandboxId)) {
      return true;
    }

    throw new ForbiddenException({ success: false, error: 'You do not have access to this sandbox' });
  }

  private extractSandboxId(req: RequestWithUser): string | undefined {
    const { body, query, params } = req as RequestWithUser & {
      query?: Record<string, unknown>;
      params?: Record<string, unknown>;
    };
    const sources = [body, query, params] as Array<Record<string, unknown> | undefined>;
    for (const source of sources) {
      const value = source?.sandboxId;
      if (typeof value === 'string' && value.length > 0) {
        return value;
      }
    }
    return undefined;
  }
}
