/**
 * LSP Definition Tool
 *
 * Find where a symbol is defined using the language server.
 */

import path from "node:path";
import { tool } from "@opencode-ai/plugin";
import { getLanguageServerConfig } from "./lib/language-config.js";
import { serverPool } from "./lib/server-pool.js";
import { filePathToUri } from "./lib/lsp-client.js";
import type { LspLocation, LspRange } from "./lib/types.js";

/**
 * LSP LocationLink response shape (used by some servers)
 */
interface LocationLink {
  originSelectionRange?: LspRange;
  targetUri: string;
  targetRange: LspRange;
  targetSelectionRange: LspRange;
}

/**
 * Possible response types from textDocument/definition
 */
type DefinitionResult = LspLocation | LspLocation[] | LocationLink[] | null;

/**
 * Check if an object is a LocationLink (has targetUri) vs Location (has uri)
 */
function isLocationLink(obj: LspLocation | LocationLink): obj is LocationLink {
  return "targetUri" in obj;
}

/**
 * Extract uri and range from either Location or LocationLink
 */
function extractLocationInfo(loc: LspLocation | LocationLink): {
  uri: string;
  range: LspRange;
} {
  if (isLocationLink(loc)) {
    return { uri: loc.targetUri, range: loc.targetSelectionRange };
  }
  return { uri: loc.uri, range: loc.range };
}

/**
 * Convert a file:// URI back to an absolute file path
 */
function uriToFilePath(uri: string): string {
  return new URL(uri).pathname;
}

/**
 * Format a location as "filepath:line:character" (1-based)
 */
function formatLocation(loc: LspLocation | LocationLink): string {
  const { uri, range } = extractLocationInfo(loc);
  const filePath = uriToFilePath(uri);
  // Convert from 0-based LSP to 1-based human-readable
  const line = range.start.line + 1;
  const character = range.start.character + 1;
  return `${filePath}:${line}:${character}`;
}

export default tool({
  description:
    "Find where a symbol is defined using the language server. Returns the file path, line, and character of the definition. Works for Go (gopls), TypeScript/JavaScript (typescript-language-server), Python (ty), and Rust (rust-analyzer).",
  args: {
    file: tool.schema
      .string()
      .describe("Absolute path to the file containing the symbol"),
    line: tool.schema
      .number()
      .int()
      .min(0)
      .describe("Zero-based line number of the symbol"),
    character: tool.schema
      .number()
      .int()
      .min(0)
      .describe("Zero-based character offset of the symbol on the line"),
  },
  async execute(args, context) {
    try {
      // Resolve relative paths using worktree
      const filePath = path.resolve(context.worktree, args.file);

      // Get language server config for the file
      const config = getLanguageServerConfig(filePath);
      if (!config) {
        const ext = path.extname(filePath) || "(no extension)";
        return `Unsupported file type: ${ext}. Supported: .go, .ts, .tsx, .js, .jsx, .py, .pyi, .rs`;
      }

      // Get client from pool
      const client = await serverPool.getClient(config, context.worktree);

      // Open the document
      await client.openDocument(filePath);

      // Send textDocument/definition request
      const result = await client.sendRequest<
        {
          textDocument: { uri: string };
          position: { line: number; character: number };
        },
        DefinitionResult
      >("textDocument/definition", {
        textDocument: { uri: filePathToUri(filePath) },
        position: { line: args.line, character: args.character },
      });

      // Normalize to array
      const locations: (LspLocation | LocationLink)[] = result
        ? Array.isArray(result)
          ? result
          : [result]
        : [];

      // Check for empty result
      if (locations.length === 0) {
        return "No definition found.";
      }

      // Format each location and join with newline
      return locations.map(formatLocation).join("\n");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return `LSP error: ${message}`;
    }
  },
});
