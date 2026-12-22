export type Stats = { count: (name: string, n?: number) => void; flush: () => Promise<void> };
export declare const STATS: Set<string>;
export declare function makeStats(o: { root: string; now?: () => number; writeAtomic: (file: string, data: string) => Promise<void> }): Stats;
export declare const noStats: Stats;
