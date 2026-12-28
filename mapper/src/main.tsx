import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.js";
import { CFG, CONFIG_ERRORS } from "./campaign.js";
import { ExampleProvider } from "./shared/index.js";
import "./aef/zstd.js";
import { initTheme } from "./theme/theme.js";

initTheme(); // before the first render: no flash of the light theme
document.title = CFG.title || CFG.heading || "PlotCall";
const root = document.getElementById("root")!;

if ((window as { PLOTCALL_LEAVING?: boolean }).PLOTCALL_LEAVING) {
  // the campaign is a point one, and the browser is on its way there (settings.js `toItsPage`)
} else if (CONFIG_ERRORS.length) {
  // As in the point mode: labelling a whole round on the wrong classes is worse than not starting.
  root.className = "config-errors";
  const h = document.createElement("h1"), list = document.createElement("ul"), p = document.createElement("p");
  h.textContent = "The campaign's settings need fixing before anyone labels";
  list.append(...CONFIG_ERRORS.map((e) => Object.assign(document.createElement("li"), { textContent: e })));
  p.textContent = "Change them on the Setup page or in plotcall.yaml, or open the page with a different link, then reload.";
  root.append(h, list, p);
} else {
  createRoot(root).render(
    <StrictMode>
      <ExampleProvider>
        <App />
      </ExampleProvider>
    </StrictMode>,
  );
}
