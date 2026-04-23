import { getLanguageServerConfig } from "#lib/language-config.js";
import { writeFileSync, unlinkSync } from "node:fs";

const TEST_FILE = "/tmp/agentic-lsp-test.ts";
const TEST_CONTENT = `const greeting: string = "hello";
console.log(greeting);
`;

// Type definition for the LspClient we expect
interface LspClientInstance {
  start(): Promise<void>;
  openDocument(filePath: string): Promise<void>;
  sendRequest<P, R>(method: string, params: P): Promise<R>;
  shutdown(): Promise<void>;
}

type LspClientConstructor = new (config: unknown, workspaceRoot: string) => LspClientInstance;

async function main(): Promise<void> {
  console.log("agentic-lsp smoke test");
  console.log("======================\n");

  // Create test file
  writeFileSync(TEST_FILE, TEST_CONTENT);
  console.log(`Created test file: ${TEST_FILE}`);
  console.log("Content:");
  console.log(TEST_CONTENT);

  // Get config for TypeScript files
  const config = getLanguageServerConfig(TEST_FILE);
  if (!config) {
    console.log("✗ Smoke test failed: No language server config found for .ts files");
    process.exit(1);
  }

  console.log(`Using language server: ${config.id}`);
  console.log(`Command: ${config.command} ${config.args.join(" ")}\n`);

  // Dynamic import with type assertion to work around module scope typing issues
  const LspClientModule = await import("#lib/lsp-client.js");
  const LspClient = LspClientModule.default as unknown as LspClientConstructor;

  let client: LspClientInstance | null = null;

  try {
    // Create and start the LSP client
    client = new LspClient(config, "/tmp");
    console.log("Starting language server...");
    await client.start();
    console.log("Language server started.\n");

    // Open the test document
    console.log("Opening document...");
    await client.openDocument(TEST_FILE);
    console.log("Document opened.\n");

    // Send hover request for position {line: 0, character: 6} (over "greeting")
    console.log("Sending hover request for 'greeting' (line 0, character 6)...");
    interface HoverParams {
      textDocument: { uri: string };
      position: { line: number; character: number };
    }
    interface HoverResult {
      contents: unknown;
    }
    const hoverResult = await client.sendRequest<HoverParams, HoverResult | null>(
      "textDocument/hover",
      {
        textDocument: { uri: `file://${TEST_FILE}` },
        position: { line: 0, character: 6 },
      }
    );

    console.log("Hover result:");
    console.log(JSON.stringify(hoverResult, null, 2));
    console.log();

    // Shutdown
    console.log("Shutting down language server...");
    await client.shutdown();
    console.log("Language server shut down.\n");

    // Cleanup
    unlinkSync(TEST_FILE);

    console.log("✓ Smoke test passed");
  } catch (error) {
    // Cleanup on error
    try {
      unlinkSync(TEST_FILE);
    } catch {
      // Ignore cleanup errors
    }

    if (client) {
      try {
        await client.shutdown();
      } catch {
        // Ignore shutdown errors during cleanup
      }
    }

    console.log("✗ Smoke test failed:");
    console.log(error);
    process.exit(1);
  }
}

main();
