"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var IntegrationController_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.IntegrationController = void 0;
const common_1 = require("@nestjs/common");
const dns = __importStar(require("node:dns"));
const auth_guard_1 = require("../../common/guards/auth.guard");
const user_decorator_1 = require("../../common/decorators/user.decorator");
const github_service_1 = require("../../lib/github.service");
const deploy_service_1 = require("../../lib/deploy/deploy.service");
const vercel_service_1 = require("../../lib/vercel.service");
const integration_token_service_1 = require("../../lib/integration-token.service");
const e2b_service_1 = require("../../lib/e2b.service");
const idempotency_service_1 = require("../../lib/idempotency.service");
const supabase_service_1 = require("../../lib/supabase.service");
const project_service_1 = require("../project/project.service");
const entitlements_service_1 = require("../billing/entitlements.service");
const env_1 = require("../../config/env");
const OAUTH_STATE_COOKIE = 'github_oauth_state';
const OAUTH_NEXT_COOKIE = 'github_oauth_next';
const GITHUB_ACCESS_COOKIE = 'github_access';
const GITHUB_REFRESH_COOKIE = 'github_refresh';
const GITHUB_PROVIDER = 'github';
const CUSTOM_DOMAIN_REGEX = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
let IntegrationController = IntegrationController_1 = class IntegrationController {
    constructor(github, deploy, vercel, tokens, e2b, supabase, idempotency, projectService, entitlements) {
        this.github = github;
        this.deploy = deploy;
        this.vercel = vercel;
        this.tokens = tokens;
        this.e2b = e2b;
        this.supabase = supabase;
        this.idempotency = idempotency;
        this.projectService = projectService;
        this.entitlements = entitlements;
        this.logger = new common_1.Logger(IntegrationController_1.name);
    }
    cookieOptions(domain) {
        const opts = { httpOnly: true, path: '/' };
        if (domain && domain !== 'localhost') {
            opts.domain = domain;
        }
        return opts;
    }
    authorize(next, res) {
        const state = crypto.randomUUID();
        const e = (0, env_1.env)();
        const opts = this.cookieOptions(e.githubCookieDomain);
        res.cookie(OAUTH_STATE_COOKIE, state, opts);
        res.cookie(OAUTH_NEXT_COOKIE, next ?? '/', opts);
        res.redirect(this.github.authorizeUrl(state, next));
    }
    async callback(code, state, req, res) {
        try {
            const cookies = req.headers.cookie ?? '';
            const expectedState = this.parseCookie(cookies, OAUTH_STATE_COOKIE);
            const next = this.parseCookie(cookies, OAUTH_NEXT_COOKIE) ?? '/';
            const e = (0, env_1.env)();
            if (!expectedState || expectedState !== state) {
                return res.status(common_1.HttpStatus.BAD_REQUEST).json({ success: false, error: 'Invalid OAuth state' });
            }
            const token = await this.github.exchangeCode(code);
            if (!token) {
                return res.status(common_1.HttpStatus.BAD_REQUEST).json({ success: false, error: 'OAuth exchange failed' });
            }
            const opts = this.cookieOptions(e.githubCookieDomain);
            res.clearCookie(OAUTH_STATE_COOKIE, opts);
            res.clearCookie(OAUTH_NEXT_COOKIE, opts);
            const accessCookie = this.parseCookie(req.headers.cookie ?? '', (0, env_1.env)().accessTokenCookieName);
            if (accessCookie) {
                try {
                    const { data: userData } = await this.supabase.admin.auth.getUser(accessCookie);
                    if (userData.user) {
                        await this.tokens.upsert(userData.user.id, GITHUB_PROVIDER, token.access_token, token.refresh_token);
                    }
                }
                catch (storeErr) {
                    this.logger.warn(`Could not store GitHub tokens in DB: ${storeErr instanceof Error ? storeErr.message : String(storeErr)}`);
                }
            }
            return res.redirect(next);
        }
        catch (err) {
            if (err instanceof common_1.HttpException)
                throw err;
            const message = err instanceof Error ? err.message : String(err);
            this.logger.error(`GitHub OAuth callback error: ${message}`);
            return res.status(common_1.HttpStatus.INTERNAL_SERVER_ERROR).json({ success: false, error: `GitHub callback failed: ${message}` });
        }
    }
    async githubStatus(user, res) {
        const { accessToken, refreshToken, loadedFromDb } = await this.resolveGithubTokens(user.id);
        if (!accessToken) {
            return res.json({ connected: false });
        }
        const auth = await this.github.ensureValidToken(accessToken, refreshToken);
        if (auth) {
            if (loadedFromDb || auth.accessToken !== accessToken || auth.refreshToken !== refreshToken) {
                await this.tokens.upsert(user.id, GITHUB_PROVIDER, auth.accessToken, auth.refreshToken);
            }
            return res.json({ connected: true });
        }
        return res.json({ connected: false });
    }
    async githubPush(user, body) {
        if (!body.repoName || !body.files)
            throw new common_1.HttpException({ success: false, error: 'repoName and files required' }, common_1.HttpStatus.BAD_REQUEST);
        await this.entitlements.assertFeature(user.id, 'github_push');
        const projectId = body.aiWebsiteProjectId;
        const { accessToken, refreshToken, loadedFromDb } = await this.resolveGithubTokens(user.id);
        if (!accessToken) {
            throw new common_1.HttpException({ success: false, error: 'GitHub not connected' }, common_1.HttpStatus.UNAUTHORIZED);
        }
        const result = await this.github.push(accessToken, body.repoName, body.files, refreshToken);
        if (!result.ok) {
            const isSessionExpired = /session expired|reconnect/i.test(result.error || '');
            throw new common_1.HttpException({ success: false, error: result.error || 'GitHub push failed', reconnect: isSessionExpired }, isSessionExpired ? common_1.HttpStatus.UNAUTHORIZED : common_1.HttpStatus.BAD_GATEWAY);
        }
        const finalAccess = result.accessToken || accessToken;
        const finalRefresh = result.refreshToken || refreshToken;
        if (loadedFromDb || result.accessToken || result.refreshToken) {
            await this.tokens.upsert(user.id, GITHUB_PROVIDER, finalAccess, finalRefresh);
        }
        if (projectId && result.repoUrl) {
            await this.supabase.admin
                .from('projects')
                .update({ github_repo_url: result.repoUrl })
                .eq('id', projectId)
                .eq('user_id', user.id);
            await this.projectService.upsertAiWebsiteJson(user.id, projectId, {
                deployment: { githubRepoUrl: result.repoUrl },
            });
        }
        return result;
    }
    async githubDisconnect(user, res) {
        await this.tokens.delete(user.id, GITHUB_PROVIDER);
        const opts = this.cookieOptions((0, env_1.env)().githubCookieDomain);
        res.clearCookie(GITHUB_ACCESS_COOKIE, opts);
        res.clearCookie(GITHUB_REFRESH_COOKIE, opts);
        return { success: true, disconnected: true };
    }
    async deployProvider() {
        return { success: true, provider: (0, env_1.env)().deployProvider };
    }
    async checkDomain(domain) {
        if (!domain)
            throw new common_1.HttpException({ success: false, error: 'domain required' }, common_1.HttpStatus.BAD_REQUEST);
        const result = await this.deploy.checkDomain(domain);
        return { success: true, ...result };
    }
    async deploySite(user, body) {
        if (!body.repoUrl || !body.projectName) {
            throw new common_1.HttpException({ success: false, error: 'repoUrl and projectName required' }, common_1.HttpStatus.BAD_REQUEST);
        }
        await this.entitlements.assertFeature(user.id, 'deploy');
        if (body.customDomain) {
            await this.entitlements.assertFeature(user.id, 'custom_domain');
        }
        const repoUrl = body.repoUrl;
        const projectName = body.projectName;
        const { accessToken: githubToken, refreshToken: githubRefreshToken, loadedFromDb } = await this.resolveGithubTokens(user.id);
        if (!githubToken) {
            throw new common_1.HttpException({ success: false, error: 'GitHub access token required' }, common_1.HttpStatus.UNAUTHORIZED);
        }
        const projectInfo = await this.github.getProject(githubToken, repoUrl, githubRefreshToken);
        if (!projectInfo.ok) {
            throw new common_1.HttpException({ success: false, error: projectInfo.error || 'Could not resolve GitHub repository' }, common_1.HttpStatus.BAD_GATEWAY);
        }
        if (projectInfo.accessToken) {
            const finalAccess = projectInfo.accessToken || githubToken;
            const finalRefresh = projectInfo.refreshToken || githubRefreshToken;
            if (loadedFromDb || projectInfo.accessToken || projectInfo.refreshToken) {
                await this.tokens.upsert(user.id, GITHUB_PROVIDER, finalAccess, finalRefresh);
            }
        }
        const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey : '';
        return this.idempotency.process(idempotencyKey, async () => {
            const baseDomain = this.deploy.activeProvider === 'vercel'
                ? (0, env_1.env)().vercelDefaultDomain || 'vercel.app'
                : (0, env_1.env)().deployBaseDomain;
            const domainUrl = body.customDomain ? `https://${body.customDomain}` : `https://${projectName}.${baseDomain}`;
            const result = await this.deploy.deploy({
                repoUrl,
                projectName,
                customDomain: body.customDomain,
                projectId: body.projectId,
                githubToken,
            });
            if (!result.ok) {
                throw new common_1.HttpException({ success: false, error: result.error || 'Vercel deploy failed' }, common_1.HttpStatus.BAD_GATEWAY);
            }
            if (body.projectId && result.appUuid) {
                const appUuid = String(result.appUuid);
                const finalDomainUrl = String(result.domainUrl || domainUrl);
                const deployedAt = new Date().toISOString();
                const isOpenhost = this.deploy.activeProvider === 'openhost';
                await this.supabase.admin
                    .from('projects')
                    .update(isOpenhost
                    ? {
                        openhost_app_uuid: appUuid,
                        openhost_domain_url: finalDomainUrl,
                    }
                    : {
                        vercel_project_id: appUuid,
                        vercel_domain_url: finalDomainUrl,
                        vercel_deployed_at: deployedAt,
                    })
                    .eq('id', body.projectId)
                    .eq('user_id', user.id);
                await this.projectService.upsertAiWebsiteJson(user.id, body.projectId, {
                    project: { name: projectName },
                    deployment: isOpenhost
                        ? {
                            platform: this.deploy.activeProvider,
                            githubRepoUrl: repoUrl,
                            openhostAppUuid: appUuid,
                            openhostDomainUrl: finalDomainUrl,
                            openhostDeployedAt: deployedAt,
                        }
                        : {
                            platform: this.deploy.activeProvider,
                            githubRepoUrl: repoUrl,
                            vercelProjectId: appUuid,
                            vercelDomainUrl: finalDomainUrl,
                            vercelDeployedAt: deployedAt,
                        },
                });
            }
            return { ...result, provider: this.deploy.activeProvider };
        }, 86400);
    }
    async vercelStatus(deploymentUuid, appUuid) {
        if (!deploymentUuid || !appUuid) {
            throw new common_1.HttpException({ success: false, error: 'deploymentUuid and appUuid required' }, common_1.HttpStatus.BAD_REQUEST);
        }
        return this.deploy.status(deploymentUuid, appUuid);
    }
    async addCustomDomain(user, body) {
        const domain = this.parseCustomDomain(body.domain);
        await this.entitlements.assertFeature(user.id, 'custom_domain');
        return this.addVercelCustomDomain(user.id, body.projectId, domain);
    }
    async verifyCustomDomain(user, body) {
        const domain = this.parseCustomDomain(body.domain);
        await this.entitlements.assertFeature(user.id, 'custom_domain');
        return this.verifyVercelCustomDomain(user.id, body.projectId, domain);
    }
    async deployAddCustomDomain(user, body) {
        const domain = this.parseCustomDomain(body.domain);
        await this.entitlements.assertFeature(user.id, 'custom_domain');
        if (this.deploy.activeProvider === 'vercel') {
            return this.addVercelCustomDomain(user.id, body.projectId, domain);
        }
        if (!body.projectId) {
            throw new common_1.HttpException({ success: false, error: 'projectId required' }, common_1.HttpStatus.BAD_REQUEST);
        }
        const { data } = await this.supabase.admin
            .from('projects')
            .update({ custom_domain: domain })
            .eq('id', body.projectId)
            .eq('user_id', user.id)
            .select('id');
        if (!data || data.length === 0) {
            throw new common_1.HttpException({ success: false, error: 'Project not found' }, common_1.HttpStatus.NOT_FOUND);
        }
        const ip = await this.resolveSitePublicIp();
        if (!ip) {
            throw new common_1.HttpException({ success: false, error: 'Server public IP is not configured (set SITE_PUBLIC_IP)' }, common_1.HttpStatus.INTERNAL_SERVER_ERROR);
        }
        const labels = domain.split('.');
        const name = labels.length > 2 ? labels.slice(0, -2).join('.') : '@';
        return {
            success: true,
            domain,
            records: [{ type: 'A', name, value: ip }],
            misconfigured: true,
        };
    }
    async deployVerifyCustomDomain(user, body) {
        const domain = this.parseCustomDomain(body.domain);
        await this.entitlements.assertFeature(user.id, 'custom_domain');
        if (this.deploy.activeProvider === 'vercel') {
            return this.verifyVercelCustomDomain(user.id, body.projectId, domain);
        }
        const expectedIp = await this.resolveSitePublicIp();
        if (!expectedIp) {
            return { success: true, domain, verified: false };
        }
        const [v4, v6] = await Promise.all([
            dns.promises.resolve4(domain).catch(() => []),
            dns.promises.resolve6(domain).catch(() => []),
        ]);
        const verified = [...v4, ...v6].includes(expectedIp);
        return { success: true, domain, verified };
    }
    async connectUserSupabase(user, sandboxId, body) {
        if (!sandboxId || !body.supabaseUrl) {
            throw new common_1.HttpException({ success: false, error: 'sandboxId and supabaseUrl required' }, common_1.HttpStatus.BAD_REQUEST);
        }
        await this.entitlements.assertFeature(user.id, 'db_integration');
        const envContent = `VITE_SUPABASE_URL=${body.supabaseUrl}\nVITE_SUPABASE_ANON_KEY=${body.supabaseAnonKey ?? ''}\n`;
        await this.e2b.writeFile(sandboxId, '.env', envContent);
        return { success: true, message: 'Connected' };
    }
    async userSupabaseStatus(sandboxId) {
        if (!sandboxId)
            throw new common_1.HttpException({ success: false, error: 'sandboxId required' }, common_1.HttpStatus.BAD_REQUEST);
        const files = await this.e2b.readFiles(sandboxId);
        const env = files.files['.env'] ?? '';
        const match = env.match(/VITE_SUPABASE_URL=(.+)/);
        return { connected: !!match, supabaseUrl: match?.[1]?.trim() ?? null };
    }
    async disconnectUserSupabase(sandboxId) {
        if (!sandboxId)
            throw new common_1.HttpException({ success: false, error: 'sandboxId required' }, common_1.HttpStatus.BAD_REQUEST);
        await this.e2b.writeFile(sandboxId, '.env', '');
        return { success: true, message: 'Disconnected' };
    }
    parseCookie(cookieHeader, name) {
        const match = cookieHeader.match(new RegExp(`(?:^|;)\\s*${name}=([^;]+)`));
        return match ? decodeURIComponent(match[1]) : undefined;
    }
    parseCustomDomain(domain) {
        const normalized = (domain ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
        if (!normalized || !CUSTOM_DOMAIN_REGEX.test(normalized)) {
            throw new common_1.HttpException({ success: false, error: 'A valid domain is required (e.g. app.example.com)' }, common_1.HttpStatus.BAD_REQUEST);
        }
        return normalized;
    }
    async resolveVercelProjectId(userId, projectId) {
        if (!projectId) {
            throw new common_1.HttpException({ success: false, error: 'projectId required' }, common_1.HttpStatus.BAD_REQUEST);
        }
        const { data } = await this.supabase.admin
            .from('projects')
            .select('vercel_project_id')
            .eq('id', projectId)
            .eq('user_id', userId)
            .maybeSingle();
        const vercelProjectId = data?.vercel_project_id;
        if (!vercelProjectId) {
            throw new common_1.HttpException({ success: false, error: 'Project is not deployed to Vercel yet' }, common_1.HttpStatus.BAD_REQUEST);
        }
        return vercelProjectId;
    }
    async addVercelCustomDomain(userId, projectId, domain) {
        const vercelProjectId = await this.resolveVercelProjectId(userId, projectId);
        const added = await this.vercel.addDomain(vercelProjectId, domain);
        if (!added.success) {
            throw new common_1.HttpException({ success: false, error: added.error || 'Could not add domain' }, common_1.HttpStatus.BAD_GATEWAY);
        }
        const config = await this.vercel.getDomainConfig(domain);
        return {
            success: true,
            domain,
            records: config.records,
            misconfigured: config.misconfigured ?? true,
        };
    }
    async verifyVercelCustomDomain(userId, projectId, domain) {
        const vercelProjectId = await this.resolveVercelProjectId(userId, projectId);
        const result = await this.vercel.verifyDomain(vercelProjectId, domain);
        if (!result.success) {
            throw new common_1.HttpException({ success: false, error: result.error || 'Could not verify domain' }, common_1.HttpStatus.BAD_GATEWAY);
        }
        return { success: true, domain, verified: result.verified };
    }
    async resolveSitePublicIp() {
        const fromEnv = process.env.SITE_PUBLIC_IP?.trim();
        if (fromEnv)
            return fromEnv;
        const baseDomain = (0, env_1.env)().deployBaseDomain;
        if (!baseDomain || baseDomain === 'localhost')
            return null;
        const addresses = await dns.promises.resolve4(baseDomain).catch(() => []);
        return addresses[0] ?? null;
    }
    async resolveGithubTokens(userId) {
        const stored = await this.tokens.get(userId, GITHUB_PROVIDER);
        if (stored) {
            return { accessToken: stored.accessToken, refreshToken: stored.refreshToken, loadedFromDb: true };
        }
        return { loadedFromDb: false };
    }
};
exports.IntegrationController = IntegrationController;
__decorate([
    (0, common_1.Get)('github/authorize'),
    __param(0, (0, common_1.Query)('next')),
    __param(1, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], IntegrationController.prototype, "authorize", null);
__decorate([
    (0, common_1.Get)('github/callback'),
    __param(0, (0, common_1.Query)('code')),
    __param(1, (0, common_1.Query)('state')),
    __param(2, (0, common_1.Req)()),
    __param(3, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, Object, Object]),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "callback", null);
__decorate([
    (0, common_1.Get)('github/status'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard),
    __param(0, (0, user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "githubStatus", null);
__decorate([
    (0, common_1.Post)('github/push'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard),
    __param(0, (0, user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "githubPush", null);
__decorate([
    (0, common_1.Post)('github/disconnect'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard),
    __param(0, (0, user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Res)({ passthrough: true })),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "githubDisconnect", null);
__decorate([
    (0, common_1.Get)('deploy/provider'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "deployProvider", null);
__decorate([
    (0, common_1.Get)('vercel/check-domain'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard),
    __param(0, (0, common_1.Query)('domain')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "checkDomain", null);
__decorate([
    (0, common_1.Post)('vercel/deploy'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard),
    __param(0, (0, user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "deploySite", null);
__decorate([
    (0, common_1.Get)('vercel/status'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard),
    __param(0, (0, common_1.Query)('deploymentUuid')),
    __param(1, (0, common_1.Query)('appUuid')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "vercelStatus", null);
__decorate([
    (0, common_1.Post)('vercel/custom-domain'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard),
    __param(0, (0, user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "addCustomDomain", null);
__decorate([
    (0, common_1.Post)('vercel/custom-domain/verify'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard),
    __param(0, (0, user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "verifyCustomDomain", null);
__decorate([
    (0, common_1.Post)('deploy/custom-domain'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard),
    __param(0, (0, user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "deployAddCustomDomain", null);
__decorate([
    (0, common_1.Post)('deploy/custom-domain/verify'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard),
    __param(0, (0, user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "deployVerifyCustomDomain", null);
__decorate([
    (0, common_1.Post)('integrations/user-supabase/connect'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard),
    __param(0, (0, user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('sandboxId')),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "connectUserSupabase", null);
__decorate([
    (0, common_1.Get)('integrations/user-supabase/status'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard),
    __param(0, (0, common_1.Query)('sandboxId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "userSupabaseStatus", null);
__decorate([
    (0, common_1.Post)('integrations/user-supabase/disconnect'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard),
    __param(0, (0, common_1.Query)('sandboxId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", Promise)
], IntegrationController.prototype, "disconnectUserSupabase", null);
exports.IntegrationController = IntegrationController = IntegrationController_1 = __decorate([
    (0, common_1.Controller)('api'),
    __metadata("design:paramtypes", [github_service_1.GithubService,
        deploy_service_1.DeployService,
        vercel_service_1.VercelService,
        integration_token_service_1.IntegrationTokenService,
        e2b_service_1.E2BService,
        supabase_service_1.SupabaseService,
        idempotency_service_1.IdempotencyService,
        project_service_1.ProjectService,
        entitlements_service_1.EntitlementsService])
], IntegrationController);
//# sourceMappingURL=integration.controller.js.map