import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const site = "https://it-microevo.de";

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

export function loadProjects(projectsDir) {
  const entries = fs.readdirSync(projectsDir, { withFileTypes: true });
  const projects = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith("_")) continue;
    const file = path.join(projectsDir, entry.name, "project.json");
    if (!fs.existsSync(file)) continue;
    const project = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!project.slug || !project.name || !project.en || !project.de) {
      throw new Error(`${file} needs slug, name, en, and de`);
    }
    project.dir = path.join(projectsDir, entry.name);
    projects.push(project);
  }
  projects.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
  return projects;
}

function both(en, de, tag = "span") {
  return `<${tag} data-lang="en">${en}</${tag}><${tag} data-lang="de">${de}</${tag}>`;
}

function layout({ title, description, canonical, body, github }) {
  const githubAttrs = github
    ? ` data-github-owner="${escapeHtml(github.owner || "")}" data-github-repo="${escapeHtml(github.repo || "")}"`
    : "";
  return `<!doctype html>
<html lang="en" data-lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${escapeHtml(canonical)}" />
  <meta property="og:type" content="website" />
  <meta property="og:locale" content="en_GB" />
  <meta property="og:locale:alternate" content="de_DE" />
  <meta name="theme-color" content="#1f3d34" />
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  <link rel="stylesheet" href="/assets/site.css" />
  <script>
    (function () {
      try {
        var saved = localStorage.getItem("itmicroevo.lang");
        var lang = saved || ((navigator.language || "").toLowerCase().indexOf("de") === 0 ? "de" : "en");
        document.documentElement.lang = lang;
        document.documentElement.dataset.lang = lang;
      } catch (e) {}
    })();
  </script>
</head>
<body${githubAttrs}>
  <a class="skip" href="#content">Skip to content</a>
  <header class="wrap site-header">
    <a class="brand" href="/">IT-Microevo</a>
    <nav class="nav" aria-label="Site">
      <a href="/fundus/">${both("Fundus", "Fundus")}</a>
      <div class="lang" role="group" aria-label="Language">
        <button type="button" data-set-lang="de" aria-pressed="false">DE</button>
        <button type="button" data-set-lang="en" aria-pressed="true">EN</button>
      </div>
    </nav>
  </header>
  <main id="content">${body}</main>
  <footer class="wrap site-footer">
    <p>${both("© 2026 IT-Microevo. Free to use. Source available to read.", "© 2026 IT-Microevo. Kostenlos nutzbar. Quellcode einsehbar.")}</p>
    <p><a href="/license/">${both("License", "Lizenz")}</a></p>
  </footer>
  <script src="/assets/site.js"></script>
</body>
</html>
`;
}

function downloadBlock(project) {
  const downloads = project.downloads;
  if (!downloads) return "";
  const owner = downloads.github?.owner || "";
  const repo = downloads.github?.repo || "";
  const items = (downloads.items || [])
    .map((item) => {
      const override = downloads.overrides?.[item.id] || "";
      const href = override || (owner && repo ? `https://github.com/${owner}/${repo}/releases/latest` : "");
      const classAttr = href
        ? ` class="download"`
        : ` class="download is-disabled" aria-disabled="true"`;
      const hrefAttr = href ? ` href="${escapeHtml(href)}"` : "";
      const stateEn = override ? "Direct download" : owner ? "Latest release" : "Release pending";
      const stateDe = override ? "Direkter Download" : owner ? "Aktuelles Release" : "Release folgt";
      return `<a${classAttr}${hrefAttr} data-asset="${escapeHtml(item.id)}" data-match="${escapeHtml(item.match || "")}" data-override="${escapeHtml(override)}">
        <span><span class="os">${both(escapeHtml(item.en), escapeHtml(item.de))}</span><br /><span class="detail">${both(escapeHtml(item.detailEn || ""), escapeHtml(item.detailDe || ""))}</span></span>
        <span class="state" data-state-en="${escapeHtml(stateEn)}" data-state-de="${escapeHtml(stateDe)}"></span>
      </a>`;
    })
    .join("\n");
  return `<section class="downloads">
    <h2>${both("Download", "Download")}</h2>
    <p class="note">${both("Installers are served from the release host, not from this website.", "Die Installer kommen vom Release-Server, nicht von dieser Website.")}</p>
    <div class="download-grid">${items}</div>
  </section>`;
}

function requirementsBlock(project) {
  if (!project.requirements) return "";
  const en = (project.requirements.en || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  const de = (project.requirements.de || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("");
  return `<section class="requirements"><h2>${both("Requirements", "Voraussetzungen")}</h2><ul data-lang="en">${en}</ul><ul data-lang="de">${de}</ul></section>`;
}

function projectPage(project) {
  const paragraphs = (lang) =>
    (project[lang].paragraphs || []).map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join("");
  const features = (lang) =>
    (project[lang].features || []).map((feature) => `<li>${escapeHtml(feature)}</li>`).join("");
  const shots = (project.shots || [])
    .map(
      (shot) => `<figure data-lang="${escapeHtml(shot.lang || "en")}">
        <img src="/${escapeHtml(project.slug)}/${escapeHtml(shot.file)}" alt="${escapeHtml(shot.alt || project.name)}" />
      </figure>`,
    )
    .join("");
  const body = `<article class="wrap project">
    <p class="platforms">${escapeHtml((project.platforms || []).join(" · "))}</p>
    <h1>${escapeHtml(project.name)}</h1>
    <p class="tagline">${both(escapeHtml(project.en.tagline), escapeHtml(project.de.tagline))}</p>
    <div class="shots">${shots}</div>
    <div class="columns">
      <div>
        <div class="prose">
          <div data-lang="en">${paragraphs("en")}</div>
          <div data-lang="de">${paragraphs("de")}</div>
        </div>
        <ul class="features" data-lang="en">${features("en")}</ul>
        <ul class="features" data-lang="de">${features("de")}</ul>
      </div>
      <aside>
        ${downloadBlock(project)}
        ${requirementsBlock(project)}
        <p class="license-note">${both(escapeHtml(project.license?.en || ""), escapeHtml(project.license?.de || ""))}</p>
      </aside>
    </div>
  </article>`;
  return layout({
    title: `${project.name} · IT-Microevo`,
    description: project.en.card,
    canonical: `${site}/${project.slug}/`,
    body,
    github: project.downloads?.github,
  });
}

function homePage(projects) {
  const cards = projects
    .map(
      (project) => `<a class="card" href="/${escapeHtml(project.slug)}/">
        <strong>${escapeHtml(project.name)}</strong>
        <p>${both(escapeHtml(project.en.card), escapeHtml(project.de.card))}</p>
        <span class="platforms">${escapeHtml((project.platforms || []).join(" · "))}</span>
      </a>`,
    )
    .join("");
  const empty = `<p class="lede">${both("No projects yet.", "Noch keine Projekte.")}</p>`;
  const body = `<section class="wrap hero">
    <h1>IT-Microevo</h1>
    <p class="lede">${both("Small programs that stay on your computer.", "Kleine Programme, die auf dem eigenen Rechner bleiben.")}</p>
    <h2 class="section-title">${both("Projects", "Projekte")}</h2>
    ${projects.length ? `<div class="cards">${cards}</div>` : empty}
  </section>`;
  return layout({
    title: "IT-Microevo",
    description: "Small programs that stay on your computer. Fundus finds files by name.",
    canonical: `${site}/`,
    body,
  });
}

function licensePage(text) {
  const body = `<article class="wrap license-page">
    <h1>${both("License", "Lizenz")}</h1>
    <p class="lede">${both("Free to download and use. Source available to read. Changes and redistribution are not allowed.", "Kostenlos herunterladen und nutzen. Quellcode einsehbar. Änderungen und Weitergabe sind nicht erlaubt.")}</p>
    <pre>${escapeHtml(text)}</pre>
  </article>`;
  return layout({
    title: "License · IT-Microevo",
    description: "Fundus source-available license.",
    canonical: `${site}/license/`,
    body,
  });
}

export function renderPages(projects, licenseText) {
  const pages = {
    "index.html": homePage(projects),
    "license/index.html": licensePage(licenseText),
  };
  for (const project of projects) {
    pages[`${project.slug}/index.html`] = projectPage(project);
  }
  return pages;
}

export function build({ root = repoRoot, outDir = path.join(here, "dist") } = {}) {
  const projects = loadProjects(path.join(root, "website", "projects"));
  const licensePath = path.join(root, "LICENSE");
  const licenseText = fs.existsSync(licensePath) ? fs.readFileSync(licensePath, "utf8") : "";
  const pages = renderPages(projects, licenseText);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, "assets"), { recursive: true });
  for (const [rel, html] of Object.entries(pages)) {
    const target = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, html);
  }
  fs.copyFileSync(path.join(here, "src", "site.css"), path.join(outDir, "assets", "site.css"));
  fs.copyFileSync(path.join(here, "src", "site.js"), path.join(outDir, "assets", "site.js"));
  fs.copyFileSync(path.join(here, "src", "favicon.svg"), path.join(outDir, "favicon.svg"));
  for (const project of projects) {
    for (const shot of project.shots || []) {
      const source = path.join(project.dir, shot.file);
      if (!fs.existsSync(source)) continue;
      const target = path.join(outDir, project.slug, shot.file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(source, target);
    }
  }
  return { outDir, pages: Object.keys(pages) };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const result = build();
  console.log(`wrote ${result.pages.length} pages to ${result.outDir}`);
}
