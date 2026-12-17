import type { IncomingMessage, ServerResponse } from "node:http";
export declare const FRIENDS: Record<string, number>;
export declare const CODE_RE: RegExp;
export declare function cleanName(raw: unknown): string | null;
export declare function cleanProfile(body: unknown): { error: string } | { name: string; pic: number; status: number[]; games: string[]; dex?: string; error?: undefined };
export declare function makeFriends(o: Record<string, unknown>): (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;
