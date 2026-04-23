/**
 * LSP Hover Tool
 *
 * Get type information and documentation for a symbol at a given position.
 */

import path from "node:path";
import { tool } from "@opencode-ai/plugin";
import { getLanguageServerConfig } from "./lib/language-config.js";
import { serverPool } from "./lib/server-pool.js";
import { filePathToUri } from "./lib/lsp-client.js";

/**
 * A MarkedString can be a plain string or a code block with language
 */
type MarkedString = string | { language: string; value: string };

/**
 * MarkupContent has a kind (markdown or plaintext) and value
 */
interface MarkupContent {
  kind: "markdown" | "plaintext";
  value: string;
}

/**
 * Hover result from the language server
 */
interface Hover {
  contents: MarkedString | MarkedString[] | MarkupContent;
  range?: {
    start: { line: number; character: number };
    end: { line: number; character: number };
  };
}

/**
 * Check if contents is a MarkupContent (has kind and value)
 */
function isMarkupContent(
  contents: MarkedString | MarkedString[] | MarkupContent
): contents is MarkupContent {
  return (
    typeof contents === "object" &&
    !Array.isArray(contents) &&
    "kind" in contents &&
    "value" in contents
  );
}

/**
 * Check if contents is a MarkedString with language (code block)
 */
function isMarkedStringWithLanguage(
  contents: MarkedString
): contents is { language: string; value: string } {
  return typeof contents === "object" && "language" in contents && "value" in contents;
}

/**
 * Extract text content from a single MarkedString
 */
function extractMarkedString(marked: MarkedString): string {
  if (typeof marked === "string") {
    return marked;
  }
  if (isMarkedStringWithLanguage(marked)) {
    return `\`\`\`${marked.language}\n${marked.value}\n\`\`\``;
  }
  return String(marked);
}

/**
 * Extract text content from Hover.contents in all its possible shapes
 */
function extractHoverContent(contents: MarkedString | MarkedString[] | MarkupContent): string {
  // MarkupContent: { kind, value }
  if (isMarkupContent(contents)) {
    return contents.value;
  }

  // Array of MarkedStrings
  if (Array.isArray(contents)) {
    return contents.map(extractMarkedString).join("\n\n---\n\n");
  }

  // Single MarkedString (string or { language, value })
  return extractMarkedString(contents);
}

export default tool({
  description:
    "Get type information and documentation for a symbol at a given position using the language server. Returns type signatures, documentation, and other hover details as provided by the language server. Works for Go (gopls), TypeScript/JavaScript (typescript-language-server), Python (ty), and Rust (rust-analyzer).",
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

      // Send textDocument/hover request
      const result = await client.sendRequest<
        {
          textDocument: { uri: string };
          position: { line: number; character: number };
        },
        Hover | null
      >("textDocument/hover", {
        textDocument: { uri: filePathToUri(filePath) },
        position: { line: args.line, character: args.character },
      });

      // Handle null result
      if (!result) {
        return "No hover information available.";
      }

      // Extract and return the content
      return extractHoverContent(result.contents);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return `LSP error: ${message}`;
    }
  },
});
