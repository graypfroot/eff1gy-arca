export const CLOUD = (import.meta.env?.VITE_ARCA_CLOUD as string | undefined) ?? "https://arca.hourofjoy.wiki";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const MAGIC = new TextEncoder().encode("ARC1");

// 24 characters of crockford base32 is 120 random bits, nobody is guessing that
export function newNumber() {
  const bytes = crypto.getRandomValues(new Uint8Array(15));
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return pretty(out);
}

export const pretty = (n: string) => n.match(/.{1,4}/g)!.join("-");

export function normalize(input: string): string | null {
  const s = input.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return s.length === 24 && [...s].every((c) => ALPHABET.includes(c)) ? s : null;
}

export interface Keys {
  token: string;
  key: CryptoKey;
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function keysFor(number: string): Promise<Keys> {
  const n = normalize(number);
  if (!n) throw new Error("That account number doesn't look right");
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(n), "HKDF", false, ["deriveBits", "deriveKey"]);
  const salt = new TextEncoder().encode("eff1gy-arca");
  const auth = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: new TextEncoder().encode("auth v1") }, base, 256);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: new TextEncoder().encode("enc v1") },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return { token: b64url(new Uint8Array(auth)), key };
}

export async function seal(key: CryptoKey, data: Uint8Array) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: MAGIC }, key, data as BufferSource));
  const out = new Uint8Array(4 + 12 + ct.length);
  out.set(MAGIC, 0);
  out.set(iv, 4);
  out.set(ct, 16);
  return out;
}

export async function unseal(key: CryptoKey, data: Uint8Array) {
  if (data.length < 32 || !MAGIC.every((b, i) => data[i] === b)) throw new Error("That isn't an Arca cloud file");
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: data.subarray(4, 16) as BufferSource, additionalData: MAGIC }, key, data.subarray(16) as BufferSource));
  } catch {
    throw new Error("Couldn't unlock that, the account number doesn't match");
  }
}

export class Conflict extends Error {
  constructor(public etag: string | null) {
    super("The cloud copy changed on another computer");
  }
}

export function cloud(keys: Keys, base = CLOUD) {
  const call = async (path: string, init: RequestInit = {}) => {
    let res: Response;
    try {
      res = await fetch(base + path, { ...init, headers: { authorization: `Bearer ${keys.token}`, ...(init.headers ?? {}) } });
    } catch {
      throw new Error("Couldn't reach the Arca cloud");
    }
    if (res.status === 412) throw new Conflict(((await res.json().catch(() => ({}))) as { etag?: string | null }).etag ?? null);
    if (!res.ok && res.status !== 404) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `The cloud said ${res.status}`);
    return res;
  };
  return {
    async get(name: string): Promise<{ data: Uint8Array; etag: string } | null> {
      const res = await call(`/v1/blobs/${name}`);
      if (res.status === 404) return null;
      return { data: await unseal(keys.key, new Uint8Array(await res.arrayBuffer())), etag: res.headers.get("etag") ?? "" };
    },
    async put(name: string, data: Uint8Array, etag: string | null): Promise<string> {
      const body = await seal(keys.key, data);
      const res = await call(`/v1/blobs/${name}`, { method: "PUT", body: body as BodyInit, headers: etag ? { "if-match": etag } : { "if-none-match": "*" } });
      return ((await res.json()) as { etag: string }).etag;
    },
    async list(): Promise<{ name: string; size: number; at: string; etag: string }[]> {
      return ((await (await call("/v1/blobs")).json()) as { blobs: { name: string; size: number; at: string; etag: string }[] }).blobs;
    },
    async forget() {
      await call("/v1/account", { method: "DELETE" });
    },
  };
}
