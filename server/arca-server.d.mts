import type { Server } from "node:http";
export const LIMITS: { blob: number; freeDisk: number; perMinute: number; newPerHour: number };
export function makeServer(opts: {
  root: string;
  check: (body: Uint8Array) => Promise<{ json: string; count: number; error?: undefined } | { error: string }>;
  now?: () => number;
  trustProxy?: boolean;
}): Server;
