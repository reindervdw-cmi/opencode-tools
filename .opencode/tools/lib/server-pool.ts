/**
 * Server pool for managing warm LSP server instances.
 *
 * Keeps servers alive after use to enable reuse across multiple tool calls.
 * Each server is keyed by "${serverId}::${workspaceRoot}".
 */

import LspClient from "./lsp-client.js";
import type { LanguageServerConfig } from "./language-config.js";

/** Default idle timeout: 5 minutes */
const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Internal pool entry tracking a client and its idle timer.
 */
interface PoolEntry {
  client: LspClient;
  lastUsed: number;
  idleTimer: NodeJS.Timeout;
}

/**
 * Generate a pool key from server config and workspace root.
 */
function makeKey(config: LanguageServerConfig, workspaceRoot: string): string {
  return `${config.id}::${workspaceRoot}`;
}

/**
 * ServerPool manages warm LSP server instances.
 *
 * - Reuses existing servers for the same language server + workspace root
 * - Shuts down servers after a configurable idle timeout
 * - Resets the idle timer on each use
 */
export class ServerPool {
  private readonly pool = new Map<string, PoolEntry>();
  private readonly idleTimeoutMs: number;

  constructor(idleTimeoutMs: number = DEFAULT_IDLE_TIMEOUT_MS) {
    this.idleTimeoutMs = idleTimeoutMs;
  }

  /**
   * Get a client for the given config and workspace root.
   *
   * If an existing client is available, resets its idle timer and returns it.
   * Otherwise, spawns a new client, starts it, and adds it to the pool.
   */
  async getClient(
    config: LanguageServerConfig,
    workspaceRoot: string
  ): Promise<LspClient> {
    const key = makeKey(config, workspaceRoot);
    const existing = this.pool.get(key);

    if (existing) {
      // Reset the idle timer
      clearTimeout(existing.idleTimer);
      existing.lastUsed = Date.now();
      existing.idleTimer = this.createIdleTimer(key, config, workspaceRoot);
      return existing.client;
    }

    // Create and start a new client
    const client = new LspClient(config, workspaceRoot);
    await client.start();

    // Create pool entry with idle timer
    const entry: PoolEntry = {
      client,
      lastUsed: Date.now(),
      idleTimer: this.createIdleTimer(key, config, workspaceRoot),
    };

    this.pool.set(key, entry);
    return client;
  }

  /**
   * Explicitly release/shutdown a client and remove from pool.
   * Does nothing if the client is not found.
   */
  async releaseClient(
    config: LanguageServerConfig,
    workspaceRoot: string
  ): Promise<void> {
    const key = makeKey(config, workspaceRoot);
    const entry = this.pool.get(key);

    if (!entry) {
      return;
    }

    clearTimeout(entry.idleTimer);
    this.pool.delete(key);
    await entry.client.shutdown();
  }

  /**
   * Shutdown all clients in the pool and clear it.
   */
  async shutdown(): Promise<void> {
    const shutdownPromises: Promise<void>[] = [];

    for (const [key, entry] of this.pool) {
      clearTimeout(entry.idleTimer);
      shutdownPromises.push(entry.client.shutdown());
    }

    this.pool.clear();
    await Promise.all(shutdownPromises);
  }

  /**
   * Return the number of active entries in the pool.
   */
  get size(): number {
    return this.pool.size;
  }

  /**
   * Create an idle timer that shuts down the client when it expires.
   */
  private createIdleTimer(
    key: string,
    config: LanguageServerConfig,
    workspaceRoot: string
  ): NodeJS.Timeout {
    return setTimeout(async () => {
      const entry = this.pool.get(key);
      if (entry) {
        this.pool.delete(key);
        console.error(
          `[server-pool] Idle timeout: shutting down ${config.id} for ${workspaceRoot}`
        );
        await entry.client.shutdown();
      }
    }, this.idleTimeoutMs);
  }
}

/** Default singleton server pool instance */
export const serverPool = new ServerPool();
export default serverPool;
