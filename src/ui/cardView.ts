import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const BUNDLE_SLOT = "/*__MCP_APPS_BUNDLE__*/";
let cached: Promise<string> | null = null;

/**
 * The approval card's HTML, self-contained: the MCP Apps client (`App`) is inlined, because
 * chat apps run cards in a sandbox that usually blocks loading scripts from anywhere else.
 */
export function cardViewHtml(): Promise<string> {
  cached ??= build();
  return cached;
}

async function build(): Promise<string> {
  const bundlePath = createRequire(import.meta.url).resolve(
    "@modelcontextprotocol/ext-apps/app-with-deps",
  );
  const [html, bundle] = await Promise.all([
    readFile(new URL("./approval-card.html", import.meta.url), "utf8"),
    readFile(bundlePath, "utf8"),
  ]);
  return html.replace(BUNDLE_SLOT, () => inlineBundle(bundle));
}

/** Turn the bundle's trailing `export{…, x as App}` into `const App = x;` so it can be inlined. */
export function inlineBundle(bundle: string): string {
  const at = bundle.lastIndexOf("export{");
  const local = /(\w+) as App\b/.exec(bundle.slice(at))?.[1];
  if (at < 0 || !local) throw new Error("Unexpected MCP Apps bundle format: App export not found");
  if (bundle.includes("</script")) throw new Error("MCP Apps bundle can't be inlined in <script>");
  return `${bundle.slice(0, at)}\nconst App = ${local};\n`;
}
