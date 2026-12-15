import type { ActualizeRequest, ActualizeResult } from './types.js';
export declare const ACTUALIZE_INSTRUCTION = "For each path, check the workspace (MCP cannot read it). Return exists and sizeBytes. Do not send file contents.";
export declare const DEFAULT_ACTUALIZE_LIMIT = 25;
export declare const MAX_ACTUALIZE_LIMIT = 50;
export declare const ACTUALIZE_RECAP_CAP = 20;
export declare const ACTUALIZE_REVIEW_ENTRIES_CAP = 5;
export declare function normalizeCatalogPath(raw: string): string | null;
export declare function clampActualizeLimit(limit?: number): number;
export declare function runActualize(projectId: string, request?: ActualizeRequest): Promise<ActualizeResult>;
//# sourceMappingURL=actualize.d.ts.map