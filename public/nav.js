// Injects the shared top navigation. Pages include it with <script type="module" src="/nav.js"></script>.
const links = [
  ["/", "Simulation"],
  ["/parts/", "Parts"],
  ["/combine/", "Combine visits"],
  ["/billing/", "Billing check"],
  ["/bot/", "Telegram bot"],
  ["/winter/", "Winter plan"],
  ["/pitch/", "Contract"],
];
const here = location.pathname.replace(/index\.html$/, "");
const nav = document.createElement("nav");
nav.className = "nav";
nav.setAttribute("aria-label", "Main");
const brand = document.createElement("span");
brand.className = "brand";
brand.textContent = "One visit";
nav.append(brand);
for (const [href, text] of links) {
  const a = document.createElement("a");
  a.href = href;
  a.textContent = text;
  if (here === href) a.setAttribute("aria-current", "page");
  nav.append(a);
}
document.body.prepend(nav);
