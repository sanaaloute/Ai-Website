import { ConflictException } from '@nestjs/common';
import { PrismaService } from '@/lib/prisma.service';
import { LocalAuthService } from './local-auth.service';

describe('LocalAuthService', () => {
  const savedEnv = { ...process.env };
  let prisma: {
    $queryRaw: jest.Mock;
    $executeRaw: jest.Mock;
  };
  let service: LocalAuthService;

  beforeEach(() => {
    process.env.LOCAL_POSTGRES = 'true';
    process.env.LOCAL_AUTH_JWT_SECRET = 'test-local-auth-secret-with-at-least-32-characters';
    prisma = {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn(async () => 1),
    };
    service = new LocalAuthService(prisma as unknown as PrismaService);
  });

  afterAll(() => {
    process.env = savedEnv;
  });

  it('creates a local user and signed access token', async () => {
    prisma.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: '9a934c39-6fc8-46a9-84ee-e1f2451406f7',
          email: 'person@example.com',
          password_hash: 'stored-hash',
          user_metadata: { full_name: 'Local User' },
        },
      ]);

    const session = await service.signUp(' Person@Example.com ', 'a-secure-password', 'Local User');

    expect(session.user.email).toBe('person@example.com');
    expect(session.user.user_metadata).toEqual({ full_name: 'Local User' });
    expect(service.verifyAccessToken(session.accessToken)?.id).toBe(session.user.id);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it('rejects duplicate local email addresses', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'existing-user' }]);

    await expect(service.signUp('person@example.com', 'a-secure-password')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });
});
