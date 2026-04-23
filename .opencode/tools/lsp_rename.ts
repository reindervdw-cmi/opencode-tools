/**
 * LSP Rename Tool
 *
 * Rename a symbol across the entire workspace using the language server.
 * Returns a summary of all files and lines that would be changed.
 * Use the apply argument to actually apply the changes to disk.
 */

import path from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { tool } from "@opencode-ai/plugin";
import { getLanguageServerConfig } from "./lib/language-config.js";
import { serverPool } from "./lib/server-pool.js";
import { filePathToUri } from "./lib/lsp-client.js";
import type { LspTextEdit } from "./lib/types.js";

/**
 * WorkspaceEdit with both changes and documentChanges support
 */
interface WorkspaceEdit {
  changes?: Record<string, LspTextEdit[]>;
  documentChanges?: DocumentChange[];
}

/**
 * Document change in documentChanges array
 */
interface DocumentChange {
  textDocument: { uri: string };
  edits: LspTextEdit[];
}

/**
 * Convert a file:// URI back to an absolute file path
 */
function uriToFilePath(uri: string): string {
  return new URL(uri).pathname;
}

/**
 * Apply a single text edit to file content
 */
function applyTextEdit(content: string, edit: LspTextEdit): string {
  const lines = content.split("\n");
  const startLine = edit.range.start.line;
  const startChar = edit.range.start.character;
  const endLine = edit.range.end.line;
  const endChar = edit.range.end.character;

  const before = lines[startLine].slice(0, startChar);
  const after = lines[endLine].slice(endChar);
  const newLines = (before + edit.newText + after).split("\n");

  lines.splice(startLine, endLine - startLine + 1, ...newLines);
  return lines.join("\n");
}

/**
 * Sort edits in reverse order (by start position descending)
 * This ensures later edits don't affect earlier offsets
 */
function sortEditsReverse(edits: LspTextEdit[]): LspTextEdit[] {
  return [...edits].sort((a, b) => {
    const lineDiff = b.range.start.line - a.range.start.line;
    if (lineDiff !== 0) return lineDiff;
    return b.range.start.character - a.range.start.character;
  });
}

/**
 * Normalize WorkspaceEdit (both changes and documentChanges formats) into a Map
 */
function normalizeWorkspaceEdit(
  edit: WorkspaceEdit
): Map<string, LspTextEdit[]> {
  const fileEdits = new Map<string, LspTextEdit[]>();

  // Handle changes (Record<uri, TextEdit[]>)
  if (edit.changes) {
    for (const [uri, edits] of Object.entries(edit.changes)) {
      const existing = fileEdits.get(uri) ?? [];
      fileEdits.set(uri, [...existing, ...edits]);
    }
  }

  // Handle documentChanges (array of {textDocument: {uri}, edits: TextEdit[]})
  if (edit.documentChanges) {
    for (const change of edit.documentChanges) {
      const uri = change.textDocument.uri;
      const existing = fileEdits.get(uri) ?? [];
      fileEdits.set(uri, [...existing, ...change.edits]);
    }
  }

  return fileEdits;
}

/**
 * Apply normalized edits to disk
 * Returns list of modified file paths
 */
function applyEdits(fileEdits: Map<string, LspTextEdit[]>): string[] {
  const modifiedFiles: string[] = [];

  for (const [uri, edits] of fileEdits) {
    const filePath = uriToFilePath(uri);
    let content = readFileSync(filePath, "utf-8");

    // Sort in reverse order and apply
    const sortedEdits = sortEditsReverse(edits);
    for (const textEdit of sortedEdits) {
      content = applyTextEdit(content, textEdit);
    }

    writeFileSync(filePath, content, "utf-8");
    modifiedFiles.push(filePath);
  }

  return modifiedFiles;
}

export default tool({
  description:
    "Rename a symbol across the entire workspace using the language server. Returns a summary of all files and lines that would be changed. Use the apply argument to actually apply the changes to disk. Works for Go (gopls), TypeScript/JavaScript (typescript-language-server), Python (ty), and Rust (rust-analyzer).",
  args: {
    file: tool.schema
      .string()
      .describe("Absolute path to the file containing the symbol to rename"),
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
    newName: tool.schema.string().min(1).describe("The new name for the symbol"),
    apply: tool.schema
      .boolean()
      .optional()
      .describe(
        "If true, apply the rename edits to disk. If false (default), only preview the changes."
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

      // Send textDocument/rename request
      const result = await client.sendRequest<
        {
          textDocument: { uri: string };
          position: { line: number; character: number };
          newName: string;
        },
        WorkspaceEdit | null
      >("textDocument/rename", {
        textDocument: { uri: filePathToUri(filePath) },
        position: { line: args.line, character: args.character },
        newName: args.newName,
      });

      // Check for empty result
      if (!result) {
        return "No rename edits returned by language server.";
      }

      // Normalize both changes and documentChanges formats
      const fileEdits = normalizeWorkspaceEdit(result);

      // Check if there are any edits
      if (fileEdits.size === 0) {
        return "No rename edits returned by language server.";
      }

      // Apply mode: write edits to disk
      if (args.apply === true) {
        const modifiedFiles = applyEdits(fileEdits);
        
        // Sync modified documents with the language server so future requests use fresh content
        for (const modifiedFile of modifiedFiles) {
          await client.syncDocument(modifiedFile);
        }
        
        const fileList = modifiedFiles.map((f) => `  - ${f}`).join("\n");
        return `Renamed to '${args.newName}'. Applied changes to ${modifiedFiles.length} file(s):\n${fileList}`;
      }

      // Preview mode (default): show summary
      const fileLines: string[] = [];
      for (const [uri, edits] of fileEdits) {
        const fp = uriToFilePath(uri);
        fileLines.push(`  ${fp}: ${edits.length} edit(s)`);
      }

      return `Rename preview: '${args.newName}'\n\nChanges in ${fileEdits.size} file(s):\n${fileLines.join("\n")}\n\nRun with apply: true to apply these changes.`;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return `LSP error: ${message}`;
    }
  },
});
