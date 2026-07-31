import { CanActivate, ExecutionContext } from '@nestjs/common';
import { SupabaseService } from "../../lib/supabase.service";
import { RedisService } from "../../lib/redis.service";
export declare class AuthGuard implements CanActivate {
    private readonly supabase;
    private readonly redisService;
    private readonly logger;
    private readonly jwtService;
    constructor(supabase: SupabaseService, redisService: RedisService);
    canActivate(context: ExecutionContext): Promise<boolean>;
    private checkProfileExists;
    private extractToken;
}
