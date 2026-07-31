"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var AuthGuard_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthGuard = void 0;
const common_1 = require("@nestjs/common");
const supabase_service_1 = require("../../lib/supabase.service");
const supabase_jwt_service_1 = require("../../lib/supabase-jwt.service");
const redis_service_1 = require("../../lib/redis.service");
const env_1 = require("../../config/env");
const PROFILE_CACHE_TTL_SECONDS = 60;
let AuthGuard = AuthGuard_1 = class AuthGuard {
    constructor(supabase, redisService) {
        this.supabase = supabase;
        this.redisService = redisService;
        this.logger = new common_1.Logger(AuthGuard_1.name);
        this.jwtService = new supabase_jwt_service_1.SupabaseJwtService(supabase);
    }
    async canActivate(context) {
        const req = context.switchToHttp().getRequest();
        const token = this.extractToken(req);
        if (!token) {
            throw new common_1.UnauthorizedException({ success: false, error: 'Unauthorized' });
        }
        const user = await this.jwtService.verifyAccessToken(token);
        if (!user) {
            throw new common_1.UnauthorizedException({ success: false, error: 'Invalid session' });
        }
        const profileExists = await this.checkProfileExists(user.id);
        if (!profileExists) {
            throw new common_1.UnauthorizedException({ success: false, error: 'User no longer exists' });
        }
        req.user = user;
        return true;
    }
    async checkProfileExists(userId) {
        const cacheKey = `auth:profile:${userId}`;
        try {
            const cached = await this.redisService.getClient().get(cacheKey);
            if (cached) {
                return true;
            }
        }
        catch (err) {
            this.logger.warn(`Profile cache read failed: ${err instanceof Error ? err.message : err}`);
        }
        const { data: profile, error: profileError } = await this.supabase.admin
            .from('users')
            .select('id')
            .eq('id', userId)
            .maybeSingle();
        if (profileError || !profile) {
            return false;
        }
        try {
            await this.redisService.getClient().set(cacheKey, '1', 'EX', PROFILE_CACHE_TTL_SECONDS);
        }
        catch (err) {
            this.logger.warn(`Profile cache write failed: ${err instanceof Error ? err.message : err}`);
        }
        return true;
    }
    extractToken(req) {
        const authHeader = req.headers['authorization'];
        if (authHeader && authHeader.startsWith('Bearer ')) {
            return authHeader.slice(7);
        }
        const cookies = req.headers['cookie'];
        if (!cookies)
            return undefined;
        const e = (0, env_1.env)();
        const names = [e.accessTokenCookieName, 'sb-access-token', 'supabase-auth-token'];
        for (const name of names) {
            const match = cookies.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
            if (match)
                return decodeURIComponent(match[1]);
        }
        return undefined;
    }
};
exports.AuthGuard = AuthGuard;
exports.AuthGuard = AuthGuard = AuthGuard_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [supabase_service_1.SupabaseService,
        redis_service_1.RedisService])
], AuthGuard);
//# sourceMappingURL=auth.guard.js.map