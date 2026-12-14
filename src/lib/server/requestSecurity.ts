import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export interface CachedTokenVerification {
  authorized: boolean;
  userIdentifier: string;
  expiresAt: number;
}

/**
 * Bounded, HMAC-keyed in-memory cache so raw Bearer tokens / GitHub PATs
 * are never retained as plaintext Map keys in process memory.
 */
export class HashedTokenVerificationCache {
  private readonly store = new Map<string, CachedTokenVerification>();

  constructor(
    private readonly hmacSecret: Buffer,
    private readonly maxEntries: number = 500
  ) {}

  private hashKey(token: string): string {
    return crypto.createHmac('sha256', this.hmacSecret).update(token, 'utf8').digest('hex');
  }

  get(token: string, now: number = Date.now()): CachedTokenVerification | null {
    if (!token) return null;
    const hashed = this.hashKey(token);
    const entry = this.store.get(hashed);
    if (!entry) return null;
    if (now >= entry.expiresAt) {
      this.store.delete(hashed);
      return null;
    }
    return entry;
  }

  set(token: string, value: CachedTokenVerification, now: number = Date.now()): void {
    if (!token) return;
    const hashed = this.hashKey(token);
    this.store.delete(hashed);
    if (this.store.size >= this.maxEntries) {
      this.prune(now);
    }
    while (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
    this.store.set(hashed, value);
  }

  delete(token: string): void {
    if (!token) return;
    this.store.delete(this.hashKey(token));
  }

  prune(now: number = Date.now()): void {
    for (const [k, entry] of this.store.entries()) {
      if (now >= entry.expiresAt) {
        this.store.delete(k);
      }
    }
  }

  get size(): number {
    return this.store.size;
  }
}

/**
 * Sliding-window per-client rate limiter with bounded map pruning (never wipes active windows).
 */
export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number,
    private readonly maxRequests: number,
    private readonly maxTrackedClients: number = 2000
  ) {}

  consume(clientKey: string, now: number = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
  } {
    const key = clientKey || 'unknown';
    const existing = this.buckets.get(key) || [];
    const active = existing.filter((ts) => now - ts < this.windowMs);

    if (active.length >= this.maxRequests) {
      this.buckets.set(key, active);
      const oldest = active[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((this.windowMs - (now - oldest)) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds
      };
    }

    active.push(now);
    // Refresh insertion order so LRU eviction drops idle clients first
    this.buckets.delete(key);
    this.buckets.set(key, active);

    if (this.buckets.size > this.maxTrackedClients) {
      this.prune(now);
      while (this.buckets.size > this.maxTrackedClients) {
        const oldestClient = this.buckets.keys().next().value;
        if (oldestClient === undefined) break;
        this.buckets.delete(oldestClient);
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - active.length),
      retryAfterSeconds: 0
    };
  }

  prune(now: number = Date.now()): void {
    for (const [k, timestamps] of this.buckets.entries()) {
      const active = timestamps.filter((ts) => now - ts < this.windowMs);
      if (active.length === 0) {
        this.buckets.delete(k);
      } else {
        this.buckets.set(k, active);
      }
    }
  }

  get size(): number {
    return this.buckets.size;
  }
}

export function resolveClientIp(req: {
  ip?: string;
  socket?: { remoteAddress?: string | undefined };
}): string {
  return String(req.ip || req.socket?.remoteAddress || 'unknown').trim() || 'unknown';
}

/**
 * Deletes leftover uploaded temp files older than `maxAgeMs` so crashes or aborted
 * uploads cannot exhaust container disk space.
 */
export async function cleanupStaleTempAudioFiles(
  dirPath: string,
  maxAgeMs: number = 60 * 60 * 1000,
  now: number = Date.now()
): Promise<number> {
  try {
    if (!fs.existsSync(dirPath)) return 0;
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    let removed = 0;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const fullPath = path.join(dirPath, entry.name);
      try {
        const stat = await fs.promises.stat(fullPath);
        if (now - stat.mtimeMs >= maxAgeMs) {
          await fs.promises.unlink(fullPath);
          removed++;
        }
      } catch {
        // Ignore individual entry errors
      }
    }
    return removed;
  } catch {
    return 0;
  }
}
