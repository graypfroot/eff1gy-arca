import type { LinkTarget } from "../eff1gy/src/components/ConsoleSaves";
import { desktop } from "../eff1gy/src/desktop";

export interface Opened {
  path: string;
  name: string;
  data: Uint8Array;
  link?: LinkTarget;
}

interface Bridge {
  loadBank(): Promise<string | null>;
  saveBank(text: string): Promise<boolean>;
  openSave(): Promise<Opened | null>;
  writeSave(file: string, data: Uint8Array): Promise<boolean>;
  saveWritten(file: string, hash: string): Promise<boolean | null>;
  onUpdate(fn: (info: { version: string; mac?: boolean }) => void): void;
  installUpdate(): Promise<void>;
  getCloud(): Promise<CloudLink | null>;
  setDirty(on: boolean): void;
  checkBank(list: { id: string; ext: string; data: string; game: string }[]): Promise<Flag[]>;
  takeInbox(): Promise<{ name: string; text: string }[]>;
  inboxDone(names: string[]): Promise<boolean>;
  openInEff1gy(file: string): Promise<boolean>;
  setCloud(value: CloudLink | null): Promise<boolean>;
}

export interface Flag {
  id: string;
  issues: { text: string; severe: boolean }[];
  event?: string;
}

export interface CloudLink {
  number: string;
  etag: string | null;
  synced?: string | null;
}

const bridge = (window as unknown as { arca?: Bridge }).arca;
const KEY = "eff1gy-arca-bank";
const CLOUD_KEY = "eff1gy-arca-cloud";

const pick = () =>
  new Promise<Opened | null>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { path: "", name: f.name, data: new Uint8Array(await f.arrayBuffer()) } : null);
    };
    input.click();
  });

const download = (name: string, data: Uint8Array) => {
  const url = URL.createObjectURL(new Blob([data as BlobPart]));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// the browser build keeps the bank in local storage so the window can be tried without electron
export const host = {
  desktop: !!bridge,
  loadBank: () => (bridge ? bridge.loadBank() : Promise.resolve(localStorage.getItem(KEY))),
  saveBank: (text: string) => (bridge ? bridge.saveBank(text) : Promise.resolve((localStorage.setItem(KEY, text), true))),
  openSave: () => (bridge ? bridge.openSave() : pick()),
  saveWritten: (file: string, hash: string): Promise<boolean | null> => (bridge ? bridge.saveWritten(file, hash) : Promise.resolve(null)),
  onUpdate: (fn: (info: { version: string; mac?: boolean }) => void) => bridge?.onUpdate(fn),
  installUpdate: () => bridge?.installUpdate(),
  checks: !!bridge,
  takeInbox: () => (bridge ? bridge.takeInbox() : Promise.resolve([])),
  inboxDone: (names: string[]) => (bridge ? bridge.inboxDone(names) : Promise.resolve(true)),
  openInEff1gy: (file: string) => bridge!.openInEff1gy(file),
  checkBank: (list: { id: string; ext: string; data: string; game: string }[]) => (bridge ? bridge.checkBank(list) : Promise.resolve([] as Flag[])),
  setDirty: (on: boolean) => {
    if (bridge) bridge.setDirty(on);
    else window.onbeforeunload = on ? (e) => e.preventDefault() : null;
  },
  getCloud: async (): Promise<CloudLink | null> => (bridge ? bridge.getCloud() : JSON.parse(localStorage.getItem(CLOUD_KEY) ?? "null")),
  setCloud: (value: CloudLink | null) =>
    bridge ? bridge.setCloud(value) : Promise.resolve((value ? localStorage.setItem(CLOUD_KEY, JSON.stringify(value)) : localStorage.removeItem(CLOUD_KEY), true)),
  consoles: !!desktop?.linkGet,
  readFound: (path: string) => desktop!.read(path) as Promise<Opened>,
  linkGet: (t: LinkTarget) => desktop!.linkGet!(t.host, t.port, t.id, t.media, t.code),
  linkPut: (t: LinkTarget, data: Uint8Array) => desktop!.linkPut!(t.host, t.port, t.id, t.media, data, t.code),
  writeSave: (file: Opened, data: Uint8Array) => (bridge && file.path ? bridge.writeSave(file.path, data) : Promise.resolve((download(file.name, data), true))),
};
