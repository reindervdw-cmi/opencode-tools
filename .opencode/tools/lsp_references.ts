/**
 * LSP References Tool
 *
 * Find all references to a symbol across the workspace using the language server.
 */

import path from "node:path";
import { tool } from "@opencode-ai/plugin";
import { getLanguageServerConfig } from "./lib/language-config.js";
import { serverPool } from "./lib/server-pool.js";
import { filePathToUri } from "./lib/lsp-client.js";
import type { LspLocation } from "./lib/types.js";

/**
 * Convert a file:// URI back to an absolute file path
 */
function uriToFilePath(uri: string): string {
  return new URL(uri).pathname;
}

/**
 * Format a location as "filepath:line:character" (1-based)
 */
function formatLocation(loc: LspLocation): string {
  const filePath = uriToFilePath(loc.uri);
  // Convert from 0-based LSP to 1-based human-readable
  const line = loc.range.start.line + 1;
  const character = loc.range.start.character + 1;
  return `${filePath}:${line}:${character}`;
}

export default tool({
  description:
    "Find all references to a symbol across the workspace using the language server. Returns file paths, lines, and character positions of every usage. Works for Go (gopls), TypeScript/JavaScript (typescript-language-server), Python (ty), and Rust (rust-analyzer).",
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
    includeDeclaration: tool.schema
      .boolean()
      .optional()
      .describe(
        "Whether to include the symbol's declaration in the results (default: true)"
      ),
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

      // Send textDocument/references request
      const result = await client.sendRequest<
        {
          textDocument: { uri: string };
          position: { line: number; character: number };
          context: { includeDeclaration: boolean };
        },
        LspLocation[] | null
      >("textDocument/references", {
        textDocument: { uri: filePathToUri(filePath) },
        position: { line: args.line, character: args.character },
        context: { includeDeclaration: args.includeDeclaration ?? true },
      });

      // Check for empty result
      if (!result || result.length === 0) {
        return "No references found.";
      }

      // Format each location with count header
      const formattedLocations = result.map(formatLocation).join("\n");
      return `Found ${result.length} reference(s):\n${formattedLocations}`;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return `LSP error: ${message}`;
    }
  },
});
