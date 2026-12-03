const STORAGE_KEY = "itmicroevo.lang";

function preferredLanguage() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === "de" || saved === "en") return saved;
  return (navigator.language || "").toLowerCase().startsWith("de") ? "de" : "en";
}

function applyLanguage(lang) {
  document.documentElement.lang = lang;
  document.documentElement.dataset.lang = lang;
  localStorage.setItem(STORAGE_KEY, lang);
  for (const button of document.querySelectorAll("[data-set-lang]")) {
    button.setAttribute("aria-pressed", button.getAttribute("data-set-lang") === lang ? "true" : "false");
  }
  for (const node of document.querySelectorAll("[data-state-en]")) {
    node.textContent = lang === "de" ? node.getAttribute("data-state-de") || "" : node.getAttribute("data-state-en") || "";
  }
}

function assetMatches(name, match) {
  const parts = match.split("&&").map((part) => part.trim().toLowerCase()).filter(Boolean);
  const lower = name.toLowerCase();
  return parts.every((part) => lower.includes(part));
}

async function resolveDownloads() {
  const root = document.querySelector("[data-github-owner]");
  if (!root) return;
  const owner = root.getAttribute("data-github-owner") || "";
  const repo = root.getAttribute("data-github-repo") || "";
  const links = [...document.querySelectorAll("[data-asset]")];
  if (!owner || !repo) return;

  const cacheKey = `itmicroevo.release.${owner}/${repo}`;
  let payload = null;
  try {
    const cached = sessionStorage.getItem(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Date.now() - parsed.at < 60 * 60 * 1000) payload = parsed.data;
    }
  } catch {
    payload = null;
  }
  if (!payload) {
    const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!response.ok) return;
    payload = await response.json();
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), data: payload }));
    } catch {
      /* ignore quota */
    }
  }
  const assets = Array.isArray(payload.assets) ? payload.assets : [];
  for (const link of links) {
    const override = link.getAttribute("data-override");
    const target = override || assets.find((asset) => assetMatches(asset.name || "", link.getAttribute("data-match") || ""))?.browser_download_url;
    if (!target) continue;
    link.href = target;
    link.classList.remove("is-disabled");
    link.removeAttribute("aria-disabled");
    const state = link.querySelector(".state");
    if (state) {
      state.setAttribute("data-state-en", payload.tag_name || "");
      state.setAttribute("data-state-de", payload.tag_name || "");
      state.textContent = payload.tag_name || "";
    }
  }
}

applyLanguage(preferredLanguage());
for (const button of document.querySelectorAll("[data-set-lang]")) {
  button.addEventListener("click", () => applyLanguage(button.getAttribute("data-set-lang")));
}
resolveDownloads().catch(() => {});
