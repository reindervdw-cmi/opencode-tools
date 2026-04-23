/**
 * Language server configuration for supported languages.
 *
 * Each entry describes how to spawn a language server and which
 * file extensions it handles.
 */

import { extname } from "node:path";

/**
 * Configuration for a language server.
 */
export interface LanguageServerConfig {
  /** Unique identifier (e.g., "gopls"). */
  id: string;
  /** Executable name (e.g., "gopls"). */
  command: string;
  /** Command line arguments (e.g., ["--stdio"]). */
  args: string[];
  /** File extensions handled (e.g., [".go"]). */
  extensions: string[];
  /** LSP language identifier (e.g., "go"). */
  languageId: string;
  /** Optional extra initialization options. */
  initializationOptions?: Record<string, unknown>;
}

/**
 * Configuration for all supported language servers.
 */
export const LANGUAGE_SERVERS: LanguageServerConfig[] = [
  {
    id: "gopls",
    command: "gopls",
    args: [],
    extensions: [".go"],
    languageId: "go",
  },
  {
    id: "typescript-language-server",
    command: "typescript-language-server",
    args: ["--stdio"],
    extensions: [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"],
    languageId: "typescript",
  },
  {
    id: "ty",
    command: "ty",
    args: ["server"],
    extensions: [".py", ".pyi"],
    languageId: "python",
  },
  {
    id: "rust-analyzer",
    command: "rust-analyzer",
    args: [],
    extensions: [".rs"],
    languageId: "rust",
  },
];

/**
 * Look up the language server configuration for a given file path.
 *
 * @param filePath - The file path to match against (e.g., "/src/main.go")
 * @returns The matching LanguageServerConfig, or undefined if no match
 */
export function getLanguageServerConfig(
  filePath: string
): LanguageServerConfig | undefined {
  const ext = extname(filePath).toLowerCase();
  if (!ext) {
    return undefined;
  }
  return LANGUAGE_SERVERS.find((config) => config.extensions.includes(ext));
}
