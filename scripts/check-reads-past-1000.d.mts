export const BASELINE: string[];
export function findingsIn(source: string, tables: Set<string>): string[];
export function compare(found: string[], baseline: string[]): { fresh: string[]; gone: string[] };
export function check(): { files: number; found: string[]; fresh: string[]; gone: string[] };
export function tableKeysFile(): string;
