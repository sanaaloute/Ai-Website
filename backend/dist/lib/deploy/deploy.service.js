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
var DeployService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.DeployService = void 0;
const common_1 = require("@nestjs/common");
const env_1 = require("../../config/env");
const vercel_service_1 = require("../vercel.service");
const prisma_service_1 = require("../prisma.service");
const encryption_service_1 = require("../encryption.service");
const database_utils_1 = require("../../modules/database/database.utils");
const coolify_runner_1 = require("./coolify.runner");
const openhost_runner_1 = require("./openhost.runner");
const unsupported_docker_runner_1 = require("./unsupported-docker.runner");
let DeployService = DeployService_1 = class DeployService {
    constructor(vercel, unsupportedDocker, coolify, openhost, prisma, encryption) {
        this.vercel = vercel;
        this.unsupportedDocker = unsupportedDocker;
        this.coolify = coolify;
        this.openhost = openhost;
        this.prisma = prisma;
        this.encryption = encryption;
        this.logger = new common_1.Logger(DeployService_1.name);
    }
    get activeProvider() {
        return (0, env_1.env)().deployProvider;
    }
    get configured() {
        return this.provider().configured;
    }
    async checkDomain(domain) {
        return this.provider().checkDomain(domain);
    }
    async deploy(params) {
        return this.provider().deploy(await this.withProjectDatabaseEnv(params));
    }
    async withProjectDatabaseEnv(params) {
        if (!params.projectId)
            return params;
        try {
            let next = params;
            if (!next.customDomain) {
                const project = await this.prisma.projects.findUnique({
                    where: { id: params.projectId },
                    select: { custom_domain: true },
                });
                if (project?.custom_domain) {
                    next = { ...next, customDomain: project.custom_domain };
                }
            }
            const db = await this.prisma.project_databases.findUnique({
                where: { project_id: params.projectId },
            });
            if (!db || db.status !== 'active')
                return next;
            const password = this.encryption.decrypt(db.password_encrypted);
            const platformUrl = process.env.DATABASE_URL;
            if (!password || !platformUrl)
                return next;
            return {
                ...next,
                env: {
                    ...next.env,
                    DATABASE_URL: (0, database_utils_1.buildProjectDatabaseUrl)(platformUrl, db.role_name, password, db.schema_name),
                },
            };
        }
        catch (err) {
            this.logger.warn(`Database env injection skipped for project ${params.projectId}: ` +
                (err instanceof Error ? err.message : String(err)));
            return params;
        }
    }
    async status(deploymentUuid, appUuid) {
        return this.provider().status(deploymentUuid, appUuid);
    }
    provider() {
        switch ((0, env_1.env)().deployProvider) {
            case 'docker':
                return this.unsupportedDocker;
            case 'coolify':
                return this.coolify;
            case 'openhost':
                return this.openhost;
            case 'vercel':
            default:
                return this.vercel;
        }
    }
};
exports.DeployService = DeployService;
exports.DeployService = DeployService = DeployService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [vercel_service_1.VercelService,
        unsupported_docker_runner_1.UnsupportedDockerDeployRunner,
        coolify_runner_1.CoolifyDeployRunner,
        openhost_runner_1.OpenhostDeployRunner,
        prisma_service_1.PrismaService,
        encryption_service_1.EncryptionService])
], DeployService);
//# sourceMappingURL=deploy.service.js.map