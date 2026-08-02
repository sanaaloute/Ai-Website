import { z } from "zod";
import { AgentTool } from "../types";
declare const copyFileSchema: z.ZodObject<{
    from: z.ZodString;
    to: z.ZodString;
}, "strip", z.ZodTypeAny, {
    to: string;
    from: string;
}, {
    to: string;
    from: string;
}>;
export declare class CopyFileTool extends AgentTool {
    name: string;
    description: string;
    schema: z.ZodObject<{
        from: z.ZodString;
        to: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        to: string;
        from: string;
    }, {
        to: string;
        from: string;
    }>;
    _call(args: z.infer<typeof copyFileSchema>): Promise<string>;
}
export {};
