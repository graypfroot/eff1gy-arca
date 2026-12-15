import type { Server } from "node:http";
export const LIMITS: { blob: number; account: number; freeDisk: number; perMinute: number; newPerHour: number };
export function makeServer(opts: { root: string; now?: () => number; trustProxy?: boolean }): Server;
