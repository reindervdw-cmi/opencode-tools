/**
 * LSP Document Symbol Tool
 *
 * Get all symbols (functions, classes, variables, etc.) in a file using the language server.
 */

import path from "node:path";
import { tool } from "@opencode-ai/plugin";
import { getLanguageServerConfig } from "./lib/language-config.js";
import { serverPool } from "./lib/server-pool.js";
import { filePathToUri } from "./lib/lsp-client.js";
import type { DocumentSymbol, SymbolInformation, SymbolKind } from "./lib/types.js";
import { SYMBOL_KIND_NAMES } from "./lib/types.js";

/**
 * Possible response types from textDocument/documentSymbol
 */
type DocumentSymbolResult = DocumentSymbol[] | SymbolInformation[] | null;

/**
 * Convert a file:// URI back to an absolute file path
 */
function uriToFilePath(uri: string): string {
  return new URL(uri).pathname;
}

/**
 * Check if an item is a DocumentSymbol (has selectionRange) vs SymbolInformation (has location)
 */
function isDocumentSymbol(
  item: DocumentSymbol | SymbolInformation
): item is DocumentSymbol {
  return "selectionRange" in item;
}

/**
 * Get human-readable symbol kind name
 */
function getSymbolKindName(kind: SymbolKind): string {
  return SYMBOL_KIND_NAMES[kind] ?? "Unknown";
}

/**
 * Format a DocumentSymbol as a tree with indentation
 */
function formatDocumentSymbol(symbol: DocumentSymbol, depth: number): string {
  const indent = "  ".repeat(depth);
  const line = symbol.selectionRange.start.line + 1;
  const kindName = getSymbolKindName(symbol.kind);
  const detail = symbol.detail ? ` [${symbol.detail}]` : "";

  let result = `${indent}${kindName} ${symbol.name}${detail} — line ${line}`;

  if (symbol.children && symbol.children.length > 0) {
    for (const child of symbol.children) {
      result += "\n" + formatDocumentSymbol(child, depth + 1);
    }
  }

  return result;
}

/**
 * Format a SymbolInformation as a flat line
 */
function formatSymbolInformation(symbol: SymbolInformation): string {
  const filePath = uriToFilePath(symbol.location.uri);
  const line = symbol.location.range.start.line + 1;
  const character = symbol.location.range.start.character + 1;
  const kindName = getSymbolKindName(symbol.kind);
  const container = symbol.containerName ? ` in ${symbol.containerName}` : "";

  return `${kindName} ${symbol.name}${container} — ${filePath}:${line}:${character}`;
}

export default tool({
  description:
    "Get all symbols (functions, classes, variables, etc.) in a file using the language server. Returns a structured list of symbols with their kind, name, and location. Works for Go (gopls), TypeScript/JavaScript (typescript-language-server), Python (ty), and Rust (rust-analyzer).",
  args: {
    file: tool.schema
      .string()
      .describe("Absolute path to the file"),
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

      // Send textDocument/documentSymbol request
      const result = await client.sendRequest<
        { textDocument: { uri: string } },
        DocumentSymbolResult
      >("textDocument/documentSymbol", {
        textDocument: { uri: filePathToUri(filePath) },
      });

      // Check for empty result
      if (!result || result.length === 0) {
        return "No symbols found.";
      }

      // Determine response type by checking first item
      const firstItem = result[0];
      if (isDocumentSymbol(firstItem)) {
        // DocumentSymbol[] - hierarchical, render as tree
        const symbols = result as DocumentSymbol[];
        const formatted = symbols
          .map((symbol) => formatDocumentSymbol(symbol, 0))
          .join("\n");
        return `Found ${symbols.length} symbol(s):\n${formatted}`;
      } else {
        // SymbolInformation[] - flat list
        const symbols = result as SymbolInformation[];
        const formatted = symbols.map(formatSymbolInformation).join("\n");
        return `Found ${symbols.length} symbol(s):\n${formatted}`;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return `LSP error: ${message}`;
    }
  },
});
