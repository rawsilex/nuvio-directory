declare const process: { env: Record<string, string | undefined> };

type NodeBuffer = Uint8Array & { toString(enc?: 'utf8' | 'base64url' | 'base64' | 'hex'): string };
type Buffer = NodeBuffer;
declare const Buffer: {
  from(input: string, encoding?: 'utf8' | 'base64url' | 'base64' | 'hex'): NodeBuffer;
  concat(list: Uint8Array[]): NodeBuffer;
};

declare module 'node:crypto' {
  interface Hash { update(data: string | Uint8Array): Hash; digest(): Uint8Array; digest(enc: 'hex' | 'base64url' | 'base64'): string; }
  export function createHash(algorithm: string): Hash;
  export function createHmac(algorithm: string, key: string | Uint8Array): Hash;
  export function randomBytes(size: number): Uint8Array & { toString(enc: 'base64url' | 'hex'): string };
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
  export function scrypt(password: string, salt: string, keylen: number, callback: (err: Error | null, key: NodeBuffer) => void): void;
}

declare module 'node:dns/promises' {
  export function lookup(hostname: string, options: { all: true }): Promise<Array<{ address: string; family: number }>>;
}

declare module 'node:net' {
  export function isIP(input: string): 0 | 4 | 6;
}
