import { resolve } from "node:path";
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";

const { outputFiles } = await build({
  // Bundle exactly one React runtime, including the shared view's JSX runtime.
  alias: {
    react: resolve("../frontend/node_modules/react"),
    "react-dom": resolve("../frontend/node_modules/react-dom"),
  },
  entryPoints: ["edge/dashboard-app.mjs"],
  bundle: true,
  write: false,
  minify: true,
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
});
const html =
  '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Spending</title><body style="color-scheme:light dark;margin:0"><main id="view">Waiting for spending data…</main><script>' +
  outputFiles[0].text.replace(/<\/script/gi, "<\\/script") +
  "</script></body></html>";
mkdirSync(".wrangler", { recursive: true });
writeFileSync(".wrangler/dashboard.generated.js", "export default " + JSON.stringify(html) + ";");
