import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  createMessageConnection,
  StreamMessageReader,
  StreamMessageWriter,
  type MessageConnection,
} from "vscode-jsonrpc/node.js";
import type {
  InitializeParams,
  InitializeResult,
  ClientCapabilities,
  DidOpenTextDocumentParams,
  DidChangeTextDocumentParams,
  DidCloseTextDocumentParams,
} from "vscode-languageserver-protocol";

/**
 * Configuration for a language server
 */
interface LanguageServerConfig {
  id: string;
  command: string;
  args: string[];
  extensions: string[];
  languageId: string;
  initializationOptions?: Record<string, unknown>;
}

/**
 * Convert an absolute file path to a file:// URI
 */
function filePathToUri(filePath: string): string {
  // On Windows, paths start with a drive letter, so we need an extra slash
  // On Unix, paths already start with /, so file:// + path works
  if (filePath.startsWith("/")) {
    return `file://${filePath}`;
  }
  // Windows path handling
  return `file:///${filePath.replace(/\\/g, "/")}`;
}

/**
 * LSP client that wraps a single language server process.
 * Communicates via stdio JSON-RPC.
 */
export default class LspClient {
  private readonly config: LanguageServerConfig;
  private readonly workspaceRoot: string;
  private process: ChildProcess | null = null;
  private connection: MessageConnection | null = null;
  private isReady = false;
  private openedDocuments = new Map<string, number>(); // uri -> version

  constructor(config: LanguageServerConfig, workspaceRoot: string) {
    this.config = config;
    this.workspaceRoot = workspaceRoot;
  }

  /**
   * Start the language server process and initialize the LSP connection.
   */
  async start(): Promise<void> {
    // Spawn the language server process
    this.process = spawn(this.config.command, this.config.args, {
      stdio: ["pipe", "pipe", "pipe"],
      cwd: this.workspaceRoot,
    });

    // Handle unexpected process exit
    this.process.on("exit", (code, signal) => {
      if (this.isReady) {
        console.error(
          `[lsp-client] Language server ${this.config.id} exited unexpectedly: code=${code}, signal=${signal}`
        );
      }
    });

    this.process.on("error", (err) => {
      console.error(
        `[lsp-client] Language server ${this.config.id} error: ${err.message}`
      );
    });

    // Forward stderr to our stderr for debugging
    this.process.stderr?.on("data", (data: Buffer) => {
      console.error(`[${this.config.id}] ${data.toString()}`);
    });

    // Set up JSON-RPC connection
    if (!this.process.stdout || !this.process.stdin) {
      throw new Error("Failed to get stdio streams from language server process");
    }

    this.connection = createMessageConnection(
      new StreamMessageReader(this.process.stdout),
      new StreamMessageWriter(this.process.stdin)
    );

    this.connection.listen();

    // Send initialize request
    const rootUri = filePathToUri(this.workspaceRoot);
    
    const capabilities: ClientCapabilities = {
      textDocument: {
        definition: { dynamicRegistration: false },
        references: { dynamicRegistration: false },
        hover: {
          contentFormat: ["markdown", "plaintext"],
          dynamicRegistration: false,
        },
        rename: { dynamicRegistration: false, prepareSupport: false },
        codeAction: {
          dynamicRegistration: false,
          codeActionLiteralSupport: {
            codeActionKind: {
              valueSet: [
                "",
                "quickfix",
                "refactor",
                "refactor.extract",
                "refactor.inline",
                "refactor.rewrite",
                "source",
                "source.organizeImports",
              ],
            },
          },
        },
        synchronization: {
          dynamicRegistration: false,
          didSave: false,
          willSave: false,
        },
        documentSymbol: {
          dynamicRegistration: false,
          hierarchicalDocumentSymbolSupport: true,
        },
      },
      workspace: {
        workspaceFolders: true,
        symbol: {
          dynamicRegistration: false,
        },
      },
    };

    const initializeParams: InitializeParams = {
      processId: process.pid,
      rootUri,
      workspaceFolders: [
        {
          uri: rootUri,
          name: this.workspaceRoot.split("/").pop() || "workspace",
        },
      ],
      capabilities,
      initializationOptions: this.config.initializationOptions,
    };

    // Send initialize request
    await this.connection.sendRequest<InitializeResult>(
      "initialize",
      initializeParams
    );

    // Send initialized notification
    this.connection.sendNotification("initialized", {});

    this.isReady = true;
  }

  /**
   * Open a document in the language server.
   * Reads the file from disk and sends textDocument/didOpen notification.
   */
  async openDocument(filePath: string): Promise<void> {
    if (!this.connection || !this.isReady) {
      throw new Error("LSP client is not started");
    }

    const uri = filePathToUri(filePath);

    // Skip if already opened
    if (this.openedDocuments.has(uri)) {
      return;
    }

    // Read file content from disk
    const text = readFileSync(filePath, "utf-8");

    const params: DidOpenTextDocumentParams = {
      textDocument: {
        uri,
        languageId: this.config.languageId,
        version: 1,
        text,
      },
    };

    this.connection.sendNotification("textDocument/didOpen", params);
    this.openedDocuments.set(uri, 1);
  }

  /**
   * Sync a document that was modified externally (e.g., after applying edits).
   * Closes and reopens the document to refresh the language server's view.
   */
  async syncDocument(filePath: string): Promise<void> {
    if (!this.connection || !this.isReady) {
      throw new Error("LSP client is not started");
    }

    const uri = filePathToUri(filePath);
    const currentVersion = this.openedDocuments.get(uri);

    if (currentVersion === undefined) {
      // Not opened yet, just open it
      await this.openDocument(filePath);
      return;
    }

    // Read new file content from disk
    const text = readFileSync(filePath, "utf-8");
    const newVersion = currentVersion + 1;

    // Send didChange with full content replacement
    const changeParams: DidChangeTextDocumentParams = {
      textDocument: {
        uri,
        version: newVersion,
      },
      contentChanges: [{ text }], // Full document sync
    };

    this.connection.sendNotification("textDocument/didChange", changeParams);
    this.openedDocuments.set(uri, newVersion);
  }

  /**
   * Close a document in the language server.
   */
  async closeDocument(filePath: string): Promise<void> {
    if (!this.connection || !this.isReady) {
      return;
    }

    const uri = filePathToUri(filePath);

    if (!this.openedDocuments.has(uri)) {
      return;
    }

    const closeParams: DidCloseTextDocumentParams = {
      textDocument: { uri },
    };

    this.connection.sendNotification("textDocument/didClose", closeParams);
    this.openedDocuments.delete(uri);
  }

  /**
   * Send an LSP request and return the response.
   */
  async sendRequest<P, R>(method: string, params: P): Promise<R> {
    if (!this.connection || !this.isReady) {
      throw new Error("LSP client is not started");
    }

    return this.connection.sendRequest<R>(method, params);
  }

  /**
   * Shutdown the language server gracefully.
   */
  async shutdown(): Promise<void> {
    if (!this.connection) {
      return;
    }

    this.isReady = false;

    try {
      // Send LSP shutdown request
      await this.connection.sendRequest("shutdown");
    } catch (err) {
      // Ignore errors during shutdown - server might already be dead
      console.error(`[lsp-client] Error during shutdown: ${err}`);
    }

    // Send exit notification
    try {
      this.connection.sendNotification("exit");
    } catch {
      // Ignore errors
    }

    // Dispose the connection
    this.connection.dispose();
    this.connection = null;

    // Kill the child process if still running
    if (this.process) {
      this.process.kill();
      this.process = null;
    }

    // Clear tracked documents
    this.openedDocuments.clear();
  }
}

export { filePathToUri, type LanguageServerConfig };
