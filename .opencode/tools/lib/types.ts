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

/**
 * Symbol kind as defined by the LSP specification.
 * Values 1-26 represent different symbol types.
 */
export type SymbolKind =
  | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10
  | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20
  | 21 | 22 | 23 | 24 | 25 | 26;

/**
 * Map from SymbolKind to human-readable names per LSP specification.
 */
export const SYMBOL_KIND_NAMES: Record<SymbolKind, string> = {
  1: "File",
  2: "Module",
  3: "Namespace",
  4: "Package",
  5: "Class",
  6: "Method",
  7: "Property",
  8: "Field",
  9: "Constructor",
  10: "Enum",
  11: "Interface",
  12: "Function",
  13: "Variable",
  14: "Constant",
  15: "String",
  16: "Number",
  17: "Boolean",
  18: "Array",
  19: "Object",
  20: "Key",
  21: "Null",
  22: "EnumMember",
  23: "Struct",
  24: "Event",
  25: "Operator",
  26: "TypeParameter",
} as const;

/**
 * Represents a symbol in a document (hierarchical structure).
 * DocumentSymbol supports nested children for tree structures.
 */
export interface DocumentSymbol {
  /** The name of this symbol. */
  name: string;
  /** Additional detail for this symbol (e.g., function signature). */
  detail?: string;
  /** The kind of this symbol. */
  kind: SymbolKind;
  /** The range enclosing this symbol (including leading/trailing whitespace). */
  range: LspRange;
  /** The range that should be selected when navigating to this symbol. */
  selectionRange: LspRange;
  /** Children of this symbol (e.g., properties of a class). */
  children?: DocumentSymbol[];
}

/**
 * Represents information about a symbol in a flat list (non-hierarchical).
 * Used by workspace symbol requests.
 */
export interface SymbolInformation {
  /** The name of this symbol. */
  name: string;
  /** The kind of this symbol. */
  kind: SymbolKind;
  /** The location of this symbol. */
  location: LspLocation;
  /** The name of the symbol containing this symbol (e.g., class name for a method). */
  containerName?: string;
}
