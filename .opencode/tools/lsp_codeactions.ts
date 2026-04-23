/**
 * LSP Code Actions Tool
 *
 * Get available code actions (quick fixes, refactorings) for a range in a file
 * using the language server. Returns a numbered list of available actions.
 * Optionally execute a specific action by its number.
 */

import path from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { tool } from "@opencode-ai/plugin";
import { getLanguageServerConfig } from "./lib/language-config.js";
import { serverPool } from "./lib/server-pool.js";
import { filePathToUri } from "./lib/lsp-client.js";
import type { LspTextEdit, LspRange } from "./lib/types.js";

/**
 * LSP Command structure
 */
interface Command {
  title: string;
  command: string;
  arguments?: unknown[];
}

/**
 * LSP CodeAction structure (may contain edit and/or command)
 */
interface CodeAction {
  title: string;
  kind?: string;
  edit?: WorkspaceEdit;
  command?: Command;
  diagnostics?: unknown[];
}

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
 * Result from textDocument/codeAction can be Command or CodeAction items
 */
type CodeActionResult = (Command | CodeAction)[] | null;

/**
 * Type guard to check if item is a CodeAction (has title but may not have command property at top level
 * that looks like a Command - Commands have command string at top level)
 */
function isCodeAction(item: Command | CodeAction): item is CodeAction {
  // CodeAction has title and may have edit, kind, diagnostics
  // Command has title, command (string), and optionally arguments
  return !("command" in item && typeof item.command === "string");
}

/**
 * Convert a file:// URI back to an absolute file path
 */
function uriToFilePath(uri: string): string {
  return new URL(uri).pathname;
}

/**
 * Apply a single text edit to file content
 * Content is split by lines, and we splice at the given range
 */
function applyTextEdit(content: string, edit: LspTextEdit): string {
  const lines = content.split("\n");
  const { start, end } = edit.range;

  // Get content before the edit range
  const beforeLines = lines.slice(0, start.line);
  const beforePartial = lines[start.line]?.slice(0, start.character) ?? "";

  // Get content after the edit range
  const afterPartial = lines[end.line]?.slice(end.character) ?? "";
  const afterLines = lines.slice(end.line + 1);

  // Reconstruct with newText in place
  const newLines = edit.newText.split("\n");

  // Build result
  const resultLines: string[] = [...beforeLines];

  if (newLines.length === 1) {
    // Single line replacement
    resultLines.push(beforePartial + newLines[0] + afterPartial);
  } else {
    // Multi-line replacement
    resultLines.push(beforePartial + newLines[0]);
    resultLines.push(...newLines.slice(1, -1));
    resultLines.push(newLines[newLines.length - 1] + afterPartial);
  }

  resultLines.push(...afterLines);

  return resultLines.join("\n");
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
 * Apply WorkspaceEdit to disk files
 * Returns list of modified file paths
 */
function applyWorkspaceEdit(edit: WorkspaceEdit): string[] {
  const modifiedFiles: string[] = [];

  // Collect all file edits from both changes and documentChanges
  const fileEdits = new Map<string, LspTextEdit[]>();

  // Handle changes (Record<uri, TextEdit[]>)
  if (edit.changes) {
    for (const [uri, edits] of Object.entries(edit.changes)) {
      const filePath = uriToFilePath(uri);
      const existing = fileEdits.get(filePath) ?? [];
      fileEdits.set(filePath, [...existing, ...edits]);
    }
  }

  // Handle documentChanges (array of {textDocument: {uri}, edits: TextEdit[]})
  if (edit.documentChanges) {
    for (const change of edit.documentChanges) {
      const filePath = uriToFilePath(change.textDocument.uri);
      const existing = fileEdits.get(filePath) ?? [];
      fileEdits.set(filePath, [...existing, ...change.edits]);
    }
  }

  // Apply edits to each file
  for (const [filePath, edits] of fileEdits) {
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
    "Get available code actions (quick fixes, refactorings) for a range in a file using the language server. Returns a numbered list of available actions. Optionally execute a specific action by its number. Works for Go (gopls), TypeScript/JavaScript (typescript-language-server), Python (ty), and Rust (rust-analyzer).",
  args: {
    file: tool.schema.string().describe("Absolute path to the file"),
    startLine: tool.schema
      .number()
      .int()
      .min(0)
      .describe("Zero-based start line of the range"),
    startCharacter: tool.schema
      .number()
      .int()
      .min(0)
      .describe("Zero-based start character of the range"),
    endLine: tool.schema
      .number()
      .int()
      .min(0)
      .describe("Zero-based end line of the range"),
    endCharacter: tool.schema
      .number()
      .int()
      .min(0)
      .describe("Zero-based end character of the range"),
    execute: tool.schema
      .number()
      .int()
      .min(1)
      .optional()
      .describe(
        "If provided, execute the code action with this number from the list (1-indexed)"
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

      // Build the range
      const range: LspRange = {
        start: { line: args.startLine, character: args.startCharacter },
        end: { line: args.endLine, character: args.endCharacter },
      };

      // Send textDocument/codeAction request
      const result = await client.sendRequest<
        {
          textDocument: { uri: string };
          range: LspRange;
          context: { diagnostics: unknown[] };
        },
        CodeActionResult
      >("textDocument/codeAction", {
        textDocument: { uri: filePathToUri(filePath) },
        range,
        context: { diagnostics: [] },
      });

      // Check for empty result
      if (!result || result.length === 0) {
        return "No code actions available for this range.";
      }

      // If execute is not provided, return numbered list
      if (args.execute === undefined) {
        const lines = result.map((item, index) => {
          const num = index + 1;
          const title = item.title;
          // CodeAction may have kind, Command does not
          const kind = isCodeAction(item) ? item.kind : undefined;
          if (kind) {
            return `${num}. [${kind}] ${title}`;
          }
          return `${num}. ${title}`;
        });
        return `Available code actions:\n${lines.join("\n")}`;
      }

      // Execute mode - get the action at the specified index
      const actionIndex = args.execute - 1; // Convert 1-based to 0-based
      if (actionIndex < 0 || actionIndex >= result.length) {
        return `Invalid action number. Available: 1-${result.length}`;
      }

      const selectedItem = result[actionIndex];
      const title = selectedItem.title;

      // Check if it's a CodeAction or just a Command
      if (isCodeAction(selectedItem)) {
        const action = selectedItem;
        const hasEdit = action.edit !== undefined;
        const hasCommand = action.command !== undefined;

        if (!hasEdit && !hasCommand) {
          return `Action '${title}' has no edit or command to apply.`;
        }

        const modifiedFiles: string[] = [];

        // Apply edit if present
        if (hasEdit && action.edit) {
          const files = applyWorkspaceEdit(action.edit);
          modifiedFiles.push(...files);
          
          // Sync modified documents with the language server
          for (const modifiedFile of files) {
            await client.syncDocument(modifiedFile);
          }
        }

        // Execute command if present
        if (hasCommand && action.command) {
          await client.sendRequest<
            { command: string; arguments?: unknown[] },
            unknown
          >("workspace/executeCommand", {
            command: action.command.command,
            arguments: action.command.arguments ?? [],
          });
        }

        // Build response
        if (hasEdit && modifiedFiles.length > 0) {
          const fileList = modifiedFiles.map((f) => `  - ${f}`).join("\n");
          return `Executed: '${title}'. Applied changes to ${modifiedFiles.length} file(s):\n${fileList}`;
        } else if (hasCommand) {
          return `Executed command: '${title}'`;
        }

        return `Executed: '${title}'`;
      } else {
        // It's a Command, execute it directly
        const command = selectedItem as Command;
        await client.sendRequest<
          { command: string; arguments?: unknown[] },
          unknown
        >("workspace/executeCommand", {
          command: command.command,
          arguments: command.arguments ?? [],
        });
        return `Executed command: '${title}'`;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return `LSP error: ${message}`;
    }
  },
});
