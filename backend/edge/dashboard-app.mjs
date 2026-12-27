import { App } from "@modelcontextprotocol/ext-apps";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import Spending from "../../frontend/src/pages/Spending.tsx";

const app = new App({ name: "Expense Tracker", version: "2.0.0" });
const root = createRoot(document.getElementById("view"));
const load = async (parameters) => {
  const result = await app.callServerTool({ name: "spending_dashboard", arguments: parameters });
  if (result.isError || !result.structuredContent) throw Error();
  return result.structuredContent;
};
let sequence = 0;
app.ontoolresult = (result) => {
  if (result.isError || !result.structuredContent) root.render("Choose valid dates and try again.");
  else
    root.render(
      createElement(Spending, {
        key: ++sequence,
        initial: result.structuredContent,
        load,
        open: async (url) => {
          const result = await app.openLink({ url });
          if (result?.isError) throw Error();
        },
      }),
    );
};
app.connect().catch(() => root.render("Open the dashboard link in the chat response."));
