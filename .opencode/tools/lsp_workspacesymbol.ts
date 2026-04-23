/**
 * LSP Workspace Symbol Tool
 *
 * Search for symbols across the entire workspace using the language server.
 */

import path from "node:path";
import { readdirSync } from "node:fs";
import { tool } from "@opencode-ai/plugin";
import { getLanguageServerConfig } from "./lib/language-config.js";
import { serverPool } from "./lib/server-pool.js";
import type { SymbolInformation, SymbolKind } from "./lib/types.js";
import { SYMBOL_KIND_NAMES } from "./lib/types.js";

/**
 * Convert a file:// URI back to an absolute file path
 */
function uriToFilePath(uri: string): string {
  return new URL(uri).pathname;
}

/**
 * Get a human-readable name for a symbol kind
 */
function getSymbolKindName(kind: number): string {
  return SYMBOL_KIND_NAMES[kind as SymbolKind] ?? "Unknown";
}

/**
 * Try to find a source file in the workspace root to determine the language server
 */
function getFirstWorkspaceFile(worktree: string): string | null {
  // Try common source extensions in order of preference
  const extensions = [".ts", ".go", ".py", ".rs", ".js"];
  try {
    const entries = readdirSync(worktree);
    for (const ext of extensions) {
      const match = entries.find((e) => e.endsWith(ext));
      if (match) return path.join(worktree, match);
    }
  } catch {
    // ignore read errors
  }
  return null;
}

/**
 * Format a symbol as "<kind> <name> [in <container>] — <path>:<line>:<char>"
 */
function formatSymbol(symbol: SymbolInformation): string {
  const kindName = getSymbolKindName(symbol.kind);
  const filePath = uriToFilePath(symbol.location.uri);
  // Convert from 0-based LSP to 1-based human-readable
  const line = symbol.location.range.start.line + 1;
  const character = symbol.location.range.start.character + 1;

  const containerPart = symbol.containerName ? ` in ${symbol.containerName}` : "";
  return `${kindName} ${symbol.name}${containerPart} — ${filePath}:${line}:${character}`;
}

export default tool({
  description:
    "Search for symbols (functions, classes, variables, etc.) across the entire workspace using the language server. Returns matching symbols with their kind, name, file path, and location. Works for Go (gopls), TypeScript/JavaScript (typescript-language-server), Python (ty), and Rust (rust-analyzer).",
  args: {
    query: tool.schema
      .string()
      .describe(
        'The search query (e.g., a class or function name). An empty string "" returns all symbols.'
      ),
    file: tool.schema
      .string()
      .optional()
      .describe(
        "Absolute path to any file in the workspace, used to determine which language server to start. When omitted, auto-detects from workspace root."
      ),
  },
  async execute(args, context) {
    try {
      // Determine the file path for language server selection
      let filePath: string;
      if (args.file) {
        filePath = path.resolve(context.worktree, args.file);
      } else {
        const detectedFile = getFirstWorkspaceFile(context.worktree);
        if (!detectedFile) {
          return `Could not determine language server: no supported source files found in workspace root. Provide a 'file' argument.`;
        }
        filePath = detectedFile;
      }

      // Get language server config for the file
      const config = getLanguageServerConfig(filePath);
      if (!config) {
        const ext = path.extname(filePath) || "(no extension)";
        return `Unsupported file type: ${ext}. Supported: .go, .ts, .tsx, .js, .jsx, .py, .pyi, .rs`;
      }

      // Get client from pool
      const client = await serverPool.getClient(config, context.worktree);

      // Send workspace/symbol request (no document opening needed)
      const result = await client.sendRequest<
        { query: string },
        SymbolInformation[] | null
      >("workspace/symbol", {
        query: args.query,
      });

      // Check for empty result
      if (!result || result.length === 0) {
        return `No symbols found matching "${args.query}".`;
      }

      // Format each symbol with count header
      const formattedSymbols = result.map(formatSymbol).join("\n");
      return `Found ${result.length} symbol(s) matching "${args.query}":\n${formattedSymbols}`;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return `LSP error: ${message}`;
    }
  },
});
