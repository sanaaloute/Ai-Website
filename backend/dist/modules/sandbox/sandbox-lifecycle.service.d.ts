import { OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { E2BService } from "../../lib/e2b.service";
import { EntitlementsService } from "../billing/entitlements.service";
import { RedisService } from "../../lib/redis.service";
export declare class SandboxLifecycleService implements OnModuleInit, OnModuleDestroy {
    private readonly e2b;
    private readonly entitlements;
    private readonly redis;
    private readonly logger;
    private interval;
    private readonly lockToken;
    constructor(e2b: E2BService, entitlements: EntitlementsService, redis: RedisService);
    onModuleInit(): void;
    onModuleDestroy(): void;
    private runSweep;
    private checkRenewals;
}
