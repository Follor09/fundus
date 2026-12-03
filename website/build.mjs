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
    <div class="footer-row">
      <div>
        <p class="footer-brand">IT-Microevo</p>
        <p>${both("© 2026 Niko Herrmann. Free to use. Source code publicly viewable.", "© 2026 Niko Herrmann. Kostenlos nutzbar. Quellcode öffentlich einsehbar.")}</p>
      </div>
      <nav class="footer-nav" aria-label="Legal">
        <a href="/datenschutz/">${both("Privacy", "Datenschutz")}</a>
        <a href="/cookies/">Cookies</a>
        <a href="/license/">${both("License", "Lizenz")}</a>
        <a href="https://github.com/Follor09/fundus">GitHub</a>
        <a href="mailto:nhe@it-microevo.de">nhe@it-microevo.de</a>
      </nav>
    </div>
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
    <p class="note">${both("The buttons open GitHub Releases. This website does not host the installers.", "Die Schaltflächen öffnen GitHub Releases. Diese Website stellt die Installer nicht bereit.")}</p>
    <div class="download-grid">${items}</div>
    ${platformNotesBlock(project)}
  </section>`;
}

function platformNotesBlock(project) {
  const notes = Array.isArray(project.platformNotes) ? project.platformNotes : [];
  return notes
    .map((note) => {
      const command = note.command
        ? `<pre><code>${escapeHtml(note.command)}</code></pre>`
        : "";
      return `<aside class="platform-note">
        <h3>${both(escapeHtml(note.en?.title || ""), escapeHtml(note.de?.title || ""))}</h3>
        <p>${both(escapeHtml(note.en?.body || ""), escapeHtml(note.de?.body || ""))}</p>
        ${command}
      </aside>`;
    })
    .join("");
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
        <figcaption>${both("Interface illustration, not a screenshot.", "Darstellung der Oberfläche, kein Screenshot.")}</figcaption>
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
        <h2>${both("Features", "Funktionen")}</h2>
        <ul class="features" data-lang="en">${features("en")}</ul>
        <ul class="features" data-lang="de">${features("de")}</ul>
        ${requirementsBlock(project)}
        ${faqBlock(project)}
        ${sourceLink(project)}
      </div>
      <aside>
        ${downloadBlock(project)}
        <p class="license-note">${both(escapeHtml(project.license?.en || ""), escapeHtml(project.license?.de || ""))} <a href="/license/">${both("Read the license", "Lizenz lesen")}</a></p>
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

function faqBlock(project) {
  if (!Array.isArray(project.faq) || project.faq.length === 0) return "";
  const items = project.faq
    .map(
      (item) => `<details>
        <summary>${both(escapeHtml(item.en?.q || ""), escapeHtml(item.de?.q || ""))}</summary>
        <p>${both(escapeHtml(item.en?.a || ""), escapeHtml(item.de?.a || ""))}</p>
      </details>`,
    )
    .join("");
  return `<section class="faq"><h2>${both("Questions", "Fragen")}</h2>${items}</section>`;
}

function sourceLink(project) {
  const owner = project.downloads?.github?.owner || "";
  const repo = project.downloads?.github?.repo || "";
  if (!owner || !repo) return "";
  const href = `https://github.com/${owner}/${repo}`;
  return `<p class="source"><a href="${escapeHtml(href)}">${both("Source code on GitHub", "Quellcode auf GitHub")}</a></p>`;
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
  const body = `<section class="hero-band">
    <div class="wrap hero">
      <p class="kicker">IT-Microevo</p>
      <h1>${both("Small desktop tools, kept on your computer.", "Kleine Desktop-Werkzeuge, die auf dem Rechner bleiben.")}</h1>
      <p class="lede">${both("Useful programs for Windows, macOS, and Linux. Free to use. The source code is publicly viewable on GitHub. No tracking and no ads.", "Nützliche Programme für Windows, macOS und Linux. Kostenlos nutzbar. Der Quellcode ist auf GitHub öffentlich einsehbar. Kein Tracking und keine Werbung.")}</p>
      <ul class="facts">
        <li>${both("Free to use", "Kostenlos nutzbar")}</li>
        <li>${both("Source code publicly viewable", "Quellcode öffentlich einsehbar")}</li>
        <li>${both("No tracking, no ads", "Kein Tracking, keine Werbung")}</li>
      </ul>
    </div>
  </section>
  <section class="wrap about" id="about">
    <h2>${both("About IT-Microevo", "Über IT-Microevo")}</h2>
    <div class="prose about-copy">
      <div data-lang="en">
        <p>IT-Microevo makes small desktop tools for everyday file work. The aim is software you can run on Windows, macOS, and Linux without an account.</p>
        <p>The programs are free to use. The source code is published on GitHub so anyone can read it. That is not a permission to change it or to pass it on. Each project’s license says what is allowed.</p>
        <p>The tools are privacy-friendly: no tracking, no advertising, and no need to send your files anywhere. Niko Herrmann builds them. Questions go to <a href="mailto:nhe@it-microevo.de">nhe@it-microevo.de</a>.</p>
      </div>
      <div data-lang="de">
        <p>IT-Microevo macht kleine Desktop-Werkzeuge für die tägliche Arbeit mit Dateien. Das Ziel sind Programme, die unter Windows, macOS und Linux ohne Konto laufen.</p>
        <p>Die Programme sind kostenlos nutzbar. Der Quellcode liegt auf GitHub, damit ihn jeder lesen kann. Das ist keine Erlaubnis, ihn zu ändern oder weiterzugeben. Die Lizenz des jeweiligen Projekts sagt, was erlaubt ist.</p>
        <p>Die Werkzeuge sind datenschutzfreundlich: kein Tracking, keine Werbung, und die Dateien müssen nirgends hin. Niko Herrmann baut sie. Fragen gehen an <a href="mailto:nhe@it-microevo.de">nhe@it-microevo.de</a>.</p>
      </div>
    </div>
  </section>
  <section class="wrap projects-block">
    <h2 class="section-title">${both("Projects", "Projekte")}</h2>
    ${projects.length ? `<div class="cards">${cards}</div>` : empty}
  </section>`;
  return layout({
    title: "IT-Microevo",
    description: "Small desktop tools for Windows, macOS, and Linux. Free to use. Source code publicly viewable. No tracking.",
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

function privacyPage() {
  const body = `<article class="wrap legal">
    <h1>${both("Privacy", "Datenschutz")}</h1>
    <p class="lede">${both("What happens when you visit it-microevo.de, and what the Fundus app does not do.", "Was beim Besuch von it-microevo.de anfällt, und was die Anwendung Fundus nicht tut.")}</p>
    <div class="prose" data-lang="en">
      <h2>Controller</h2>
      <p>Niko Herrmann<br />Email: <a href="mailto:nhe@it-microevo.de">nhe@it-microevo.de</a></p>
      <h2>Hosting</h2>
      <p>This website is served from Niko Herrmann’s own server at home. Visitors reach that server through Cloudflare. Cloudflare acts as a proxy and CDN and processes connection data, including IP addresses. That processing can include a transfer to the United States. Cloudflare is certified under the EU-US Data Privacy Framework.</p>
      <h2>Server logs</h2>
      <p>The home server can keep technical access logs: time, requested address, status code, browser type, and the forwarded IP address. The logs are used to run and protect the site. They are not used to build usage profiles or to show ads.</p>
      <h2>No cookies, no analytics, no tracking</h2>
      <p>This website does not set cookies. It does not use analytics and it does not track visitors. The language switch stores your choice in the browser’s localStorage under the key <code>itmicroevo.lang</code>. That value is not a cookie and it is not sent to this server. Details are on the <a href="/cookies/">cookies page</a>.</p>
      <h2>Downloads and GitHub</h2>
      <p>Download buttons link to <a href="https://github.com/Follor09/fundus/releases/latest">github.com/Follor09/fundus/releases/latest</a>. Your browser may also request GitHub’s API to pick the matching installer file, and it may keep that response in sessionStorage for a short time. GitHub’s privacy policy applies to processing by GitHub: <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">GitHub General Privacy Statement</a>. The installer files are hosted by GitHub, not on the home server.</p>
      <h2>The Fundus application</h2>
      <p>Fundus keeps its file index on your computer. It does not send file names, search queries, or usage data. If “Automatically check for updates” is on (the default), the app contacts GitHub (github.com and objects.githubusercontent.com) to see whether a new version exists and, if you agree, to download it. That request includes your IP address and the usual connection data. You can switch the automatic check off in the settings; then Fundus makes no network request at startup. A manual check runs only when you click the button. There is no other telemetry.</p>
      <h2>Your rights</h2>
      <p>You can ask for access, rectification, erasure, and restriction of processing. You can object to processing and ask for data portability, where those rights apply. You can also lodge a complaint with a supervisory authority. Write to <a href="mailto:nhe@it-microevo.de">nhe@it-microevo.de</a>.</p>
    </div>
    <div class="prose" data-lang="de">
      <h2>Verantwortlicher</h2>
      <p>Niko Herrmann<br />E-Mail: <a href="mailto:nhe@it-microevo.de">nhe@it-microevo.de</a></p>
      <h2>Hosting</h2>
      <p>Diese Website liegt auf einem eigenen Server von Niko Herrmann zu Hause. Besucher erreichen ihn über Cloudflare. Cloudflare arbeitet als Proxy und CDN und verarbeitet dabei Verbindungsdaten, einschließlich IP-Adressen. Dabei kann eine Übermittlung in die USA stattfinden. Cloudflare ist nach dem EU-US Data Privacy Framework zertifiziert.</p>
      <h2>Server-Logs</h2>
      <p>Der Server zu Hause kann technische Zugriffsprotokolle speichern: Zeitpunkt, aufgerufene Adresse, Statuscode, Browsertyp und die weitergeleitete IP-Adresse. Die Protokolle dienen dem Betrieb und der Absicherung der Seite. Daraus werden keine Nutzungsprofile und keine Werbung gebaut.</p>
      <h2>Keine Cookies, keine Analyse, kein Tracking</h2>
      <p>Diese Website setzt keine Cookies. Es gibt kein Analysewerkzeug und kein Tracking. Die Sprachwahl wird im localStorage des Browsers unter dem Schlüssel <code>itmicroevo.lang</code> gespeichert. Das ist kein Cookie und wird nicht an diesen Server gesendet. Einzelheiten stehen auf der <a href="/cookies/">Cookies-Seite</a>.</p>
      <h2>Downloads und GitHub</h2>
      <p>Die Download-Schaltflächen verlinken auf <a href="https://github.com/Follor09/fundus/releases/latest">github.com/Follor09/fundus/releases/latest</a>. Der Browser kann zusätzlich die API von GitHub aufrufen, um die passende Installationsdatei zu wählen, und die Antwort kurz in sessionStorage behalten. Für die Verarbeitung durch GitHub gilt die Datenschutzerklärung von GitHub: <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">GitHub General Privacy Statement</a>. Die Installationsdateien liegen bei GitHub, nicht auf dem Server zu Hause.</p>
      <h2>Die Anwendung Fundus</h2>
      <p>Fundus behält den Dateiindex auf deinem Rechner. Es sendet keine Dateinamen, Suchanfragen oder Nutzungsdaten. Wenn „Automatisch nach Updates suchen“ an ist (die Voreinstellung), kontaktiert die Anwendung GitHub (github.com und objects.githubusercontent.com), um zu prüfen, ob eine neue Version existiert, und lädt sie herunter, wenn du zustimmst. Dabei werden deine IP-Adresse und die üblichen Verbindungsdaten übertragen. Du kannst die automatische Prüfung in den Einstellungen ausschalten; dann stellt Fundus beim Start keine Netzwerkanfrage. Eine manuelle Prüfung läuft nur, wenn du die Schaltfläche drückst. Es gibt keine weitere Telemetrie.</p>
      <h2>Deine Rechte</h2>
      <p>Du kannst Auskunft, Berichtigung, Löschung und Einschränkung der Verarbeitung verlangen. Du kannst der Verarbeitung widersprechen und Datenübertragbarkeit verlangen, soweit diese Rechte greifen. Du kannst dich außerdem bei einer Aufsichtsbehörde beschweren. Schreib an <a href="mailto:nhe@it-microevo.de">nhe@it-microevo.de</a>.</p>
    </div>
  </article>`;
  return layout({
    title: "Privacy · IT-Microevo",
    description: "Privacy notice for it-microevo.de. Controller: Niko Herrmann.",
    canonical: `${site}/datenschutz/`,
    body,
  });
}

function cookiesPage() {
  const body = `<article class="wrap legal">
    <h1>Cookies</h1>
    <p class="lede">${both("This site does not set cookies, so it does not ask for cookie consent.", "Diese Website setzt keine Cookies und fragt deshalb nicht nach einer Einwilligung.")}</p>
    <div class="prose" data-lang="en">
      <p>Nothing on it-microevo.de writes a cookie. There is no cookie banner because there is nothing to accept or refuse.</p>
      <p>The language switch stores your choice in <code>localStorage</code> under the key <code>itmicroevo.lang</code>. That value stays in your browser. It is not a cookie, and it is not sent to this server. Clearing site data for it-microevo.de removes it.</p>
      <p>On the Fundus page, the browser may keep GitHub’s latest release list in <code>sessionStorage</code> under a key that starts with <code>itmicroevo.release.</code> for up to one hour. <code>sessionStorage</code> is cleared when you close the tab. It is not a cookie and it is not sent to this server.</p>
    </div>
    <div class="prose" data-lang="de">
      <p>it-microevo.de schreibt kein Cookie. Es gibt kein Cookie-Banner, weil es nichts anzunehmen oder abzulehnen gibt.</p>
      <p>Der Sprachschalter speichert die Wahl im <code>localStorage</code> unter dem Schlüssel <code>itmicroevo.lang</code>. Der Wert bleibt im Browser. Er ist kein Cookie und wird nicht an diesen Server gesendet. Wer die Website-Daten für it-microevo.de löscht, entfernt ihn.</p>
      <p>Auf der Fundus-Seite kann der Browser die letzte Release-Liste von GitHub bis zu einer Stunde im <code>sessionStorage</code> behalten, unter einem Schlüssel, der mit <code>itmicroevo.release.</code> beginnt. <code>sessionStorage</code> wird geleert, wenn der Tab geschlossen wird. Das ist kein Cookie und wird nicht an diesen Server gesendet.</p>
    </div>
  </article>`;
  return layout({
    title: "Cookies · IT-Microevo",
    description: "it-microevo.de does not set cookies. The language choice is stored in localStorage.",
    canonical: `${site}/cookies/`,
    body,
  });
}

export function renderPages(projects, licenseText) {
  const pages = {
    "index.html": homePage(projects),
    "license/index.html": licensePage(licenseText),
    "datenschutz/index.html": privacyPage(),
    "cookies/index.html": cookiesPage(),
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
