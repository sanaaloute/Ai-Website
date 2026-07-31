import { User } from "../../types";
import { E2BService } from "../../lib/e2b.service";
import { CloneRepoDto } from "../sandbox/dto/sandbox.dto";
export declare class E2BController {
    private readonly e2b;
    constructor(e2b: E2BService);
    attach(body: {
        sandboxId?: string;
    }): Promise<{
        success: boolean;
        recovered: boolean;
        sandboxData: import("@/types").SandboxData;
    }>;
    cloneRepo(body: CloneRepoDto): Promise<{
        success: boolean;
        files: Record<string, string>;
        structure: string;
        fileCount: number;
    }>;
    sandboxes(user: User, state?: string, limit?: string): Promise<{
        success: boolean;
        sandboxes: Record<string, unknown>[];
    }>;
    terminate(body: {
        sandboxId?: string;
    }): Promise<{
        success: boolean;
        sandboxKilled: boolean;
    }>;
}
