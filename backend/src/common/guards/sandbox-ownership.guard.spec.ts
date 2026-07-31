import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';

// The real E2BService imports the ESM-only `e2b` package, which Jest (CJS)
// cannot parse. The guard only uses it as a DI token/type, so stub it.
jest.mock('@/lib/e2b.service', () => ({ E2BService: class E2BService {} }));

import { SandboxOwnershipGuard } from './sandbox-ownership.guard';
import { E2BService } from '@/lib/e2b.service';

function ctx(req: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describe('SandboxOwnershipGuard', () => {
  const e2b = {
    getSandboxOwner: jest.fn(),
    hasLocalSandbox: jest.fn(),
  };
  let guard: SandboxOwnershipGuard;

  beforeEach(() => {
    jest.resetAllMocks();
    guard = new SandboxOwnershipGuard(e2b as unknown as E2BService);
  });

  it('passes when the request targets no sandboxId', async () => {
    await expect(guard.canActivate(ctx({ body: {}, user: { id: 'u1' } }))).resolves.toBe(true);
    expect(e2b.getSandboxOwner).not.toHaveBeenCalled();
  });

  it('throws 401 when there is no authenticated user', async () => {
    await expect(guard.canActivate(ctx({ body: { sandboxId: 'sbx1' } }))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('allows the sandbox owner', async () => {
    e2b.getSandboxOwner.mockResolvedValue('u1');
    await expect(
      guard.canActivate(ctx({ body: { sandboxId: 'sbx1' }, user: { id: 'u1' } })),
    ).resolves.toBe(true);
  });

  it('rejects a non-owner with 403', async () => {
    e2b.getSandboxOwner.mockResolvedValue('u1');
    await expect(
      guard.canActivate(ctx({ body: { sandboxId: 'sbx1' }, user: { id: 'u2' } })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('reads sandboxId from query and params too', async () => {
    e2b.getSandboxOwner.mockResolvedValue('u1');
    await expect(
      guard.canActivate(ctx({ query: { sandboxId: 'sbx1' }, user: { id: 'u1' } })),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(ctx({ params: { sandboxId: 'sbx1' }, user: { id: 'u1' } })),
    ).resolves.toBe(true);
  });

  it('migration fallback: allows an unregistered sandbox with a live local handle', async () => {
    e2b.getSandboxOwner.mockResolvedValue(null);
    e2b.hasLocalSandbox.mockResolvedValue(true);
    await expect(
      guard.canActivate(ctx({ body: { sandboxId: 'sbx1' }, user: { id: 'u1' } })),
    ).resolves.toBe(true);
  });

  it('migration fallback: rejects an unregistered sandbox with no local handle', async () => {
    e2b.getSandboxOwner.mockResolvedValue(null);
    e2b.hasLocalSandbox.mockResolvedValue(false);
    await expect(
      guard.canActivate(ctx({ body: { sandboxId: 'sbx1' }, user: { id: 'u1' } })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
