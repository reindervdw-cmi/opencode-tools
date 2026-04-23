/**
 * Shared TypeScript types for LSP tools.
 *
 * These types mirror LSP protocol types but are simplified for tool usage.
 * They follow the LSP specification where positions are zero-based.
 */

/**
 * Position in a text document (zero-based line and character).
 * Per LSP spec, both line and character are zero-indexed.
 */
export interface LspPosition {
  line: number;
  character: number;
}

/**
 * Range in a text document, defined by start and end positions.
 */
export interface LspRange {
  start: LspPosition;
  end: LspPosition;
}

/**
 * A location in a document, identified by URI and range.
 */
export interface LspLocation {
  uri: string;
  range: LspRange;
}

/**
 * A text edit to apply to a document.
 */
export interface LspTextEdit {
  range: LspRange;
  newText: string;
}

/**
 * A workspace edit represents changes to multiple documents.
 * Keys are document URIs, values are arrays of text edits.
 */
export interface WorkspaceEdit {
  changes: Record<string, LspTextEdit[]>;
}

/**
 * Common code action kinds as defined by the LSP specification.
 */
export const CodeActionKind = {
  /** Empty kind, matches all code actions. */
  Empty: "",
  /** Quick fix for diagnostics. */
  QuickFix: "quickfix",
  /** Refactoring action. */
  Refactor: "refactor",
  /** Extract refactoring (e.g., extract method, extract variable). */
  RefactorExtract: "refactor.extract",
  /** Inline refactoring (e.g., inline variable). */
  RefactorInline: "refactor.inline",
  /** Rewrite refactoring. */
  RefactorRewrite: "refactor.rewrite",
  /** Source action (applies to entire file). */
  Source: "source",
  /** Organize imports action. */
  SourceOrganizeImports: "source.organizeImports",
} as const;

export type CodeActionKindType = (typeof CodeActionKind)[keyof typeof CodeActionKind];

/**
 * A code action represents a change that can be performed in code.
 */
export interface LspCodeAction {
  title: string;
  kind?: string;
  edit?: WorkspaceEdit;
  command?: {
    title: string;
    command: string;
    arguments?: unknown[];
  };
}

/**
 * Diagnostic severity levels (1=Error, 2=Warning, 3=Information, 4=Hint).
 */
export type DiagnosticSeverity = 1 | 2 | 3 | 4;

/**
 * A diagnostic represents an issue in the code (error, warning, etc.).
 */
export interface LspDiagnostic {
  range: LspRange;
  severity?: DiagnosticSeverity;
  message: string;
  source?: string;
  code?: string | number;
}

/**
 * Context object passed to OpenCode tool execute functions.
 */
export interface ToolContext {
  /** The agent identifier. */
  agent: string;
  /** The session identifier. */
  sessionID: string;
  /** The message identifier. */
  messageID: string;
  /** The current working directory. */
  directory: string;
  /** The worktree root directory. */
  worktree: string;
}
