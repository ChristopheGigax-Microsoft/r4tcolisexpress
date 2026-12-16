import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../src/backend/package.json", import.meta.url));
const sharp = require("sharp");
const root = new URL("./", import.meta.url);
const colors = { ink: "#152D43", muted: "#476078", green: "#147D68", purple: "#7750AF" };
const icons = new Map();
for (const name of [
  "azure-functions", "entra-id", "fabric", "fabric-data-agent",
  "fabric-sql-database", "copilot-studio", "dataverse",
]) {
  const contents = await readFile(new URL(`icons/${name}.svg`, root));
  icons.set(name, `data:image/svg+xml;base64,${contents.toString("base64")}`);
}

const xml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
})[char]);
const parts = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1550" viewBox="0 0 1920 1550" role="img" aria-labelledby="title description">`,
  `<title id="title">R4T Colis Express : architecture high level</title>`,
  `<desc id="description">À gauche, le Cockpit React et l'API Express utilisent Entra ID, une SQL Database Fabric et un coffre photo privé. L'API lit les événements organisateurs sur Azure Functions. À droite, l'agent Copilot Studio décrit par l'équipe est intégré au site public et connecté à WorkIQ, un Fabric Data Agent et sa source SQL, des documents, une SKILL SLA, Dataverse et des courriels. L'instance SQL commune et le mode de réponse aux courriels restent à confirmer.</desc>`,
  `<defs>
    <marker id="arrow-green" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="${colors.green}"/></marker>
    <marker id="arrow-purple" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="${colors.purple}"/></marker>
  </defs>`,
  `<rect width="1920" height="1550" fill="#F5F8FC"/>`,
];

function text(x, y, value, { size = 21, fill = colors.ink, weight = 400 } = {}) {
  parts.push(`<text x="${x}" y="${y}" font-family="Segoe UI,Arial,sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}">${xml(value)}</text>`);
}

function lines(x, y, values, options) {
  values.forEach((value, index) => text(x, y + index * 27, value, options));
}

function image(name, x, y, size = 54) {
  if (!icons.has(name)) throw new Error(`Unknown icon: ${name}`);
  parts.push(`<image x="${x}" y="${y}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid meet" href="${icons.get(name)}"/>`);
}

function neutral(kind, x, y, color) {
  const drawings = {
    people: `<circle cx="18" cy="14" r="8"/><circle cx="40" cy="18" r="7"/><path d="M4 48V39C4 22 31 22 31 39V48M33 31C47 27 53 34 53 43V48"/>`,
    browser: `<rect x="2" y="5" width="52" height="43" rx="5"/><path d="M2 17H54M10 11H13M18 11H21M17 28L10 34L17 40M39 28L46 34L39 40"/>`,
    api: `<rect x="3" y="4" width="50" height="20" rx="4"/><rect x="3" y="31" width="50" height="20" rx="4"/><path d="M12 14H15M23 14H43M12 41H15M23 41H43"/>`,
    database: `<ellipse cx="28" cy="10" rx="23" ry="8"/><path d="M5 10V44C5 55 51 55 51 44V10M5 27C5 38 51 38 51 27"/>`,
    files: `<path d="M8 3H33L47 17V52H8ZM33 3V17H47M17 27H37M17 36H37M17 45H31"/>`,
    lock: `<rect x="5" y="22" width="46" height="31" rx="5"/><path d="M15 22V14C15 -1 41 -1 41 14V22M28 34V43"/>`,
    skill: `<path d="M19 11L4 28L19 45M37 11L52 28L37 45M33 6L23 50"/>`,
    mail: `<rect x="2" y="9" width="52" height="38" rx="4"/><path d="M3 11L28 30L53 11M3 46L20 30M53 46L36 30"/>`,
  };
  if (!drawings[kind]) throw new Error(`Unknown neutral pictogram: ${kind}`);
  parts.push(`<g transform="translate(${x} ${y})" fill="none" stroke="${color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">${drawings[kind]}</g>`);
}

function card({ x, y, w, h, title, detail, icon, kind, declared = false }) {
  const accent = declared ? colors.purple : colors.green;
  parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="15" fill="white" stroke="${declared ? "#CFBFE7" : "#B9DAD2"}" stroke-width="2"/>`);
  if (icon) image(icon, x + 20, y + 23);
  else neutral(kind, x + 20, y + 23, accent);
  lines(x + 95, y + 37, title, { size: 23, weight: 650 });
  const offset = 37 + title.length * 27 + 4;
  lines(x + 95, y + offset, detail, { size: 18, fill: colors.muted });
}

function edge(path, { declared = false, arrow = true } = {}) {
  const color = declared ? "purple" : "green";
  parts.push(`<path d="${path}" fill="none" stroke="${colors[color]}" stroke-width="2.5"${declared ? ' stroke-dasharray="9 7"' : ""}${arrow ? ` marker-end="url(#arrow-${color})"` : ""}/>`);
}

text(60, 67, "R4T Colis Express", { size: 38, weight: 700 });
text(60, 108, "Cockpit opérationnel + agent client : vue high level des composants et des flux", { size: 25, fill: colors.muted });
parts.push(`<rect x="40" y="155" width="900" height="1260" rx="22" fill="#EDF6F3" stroke="#CCE3DB"/>`);
parts.push(`<rect x="980" y="155" width="900" height="1260" rx="22" fill="#F3EFF9" stroke="#DED4ED"/>`);
text(70, 199, "COCKPIT · VÉRIFIÉ DANS LE DÉPÔT", { size: 25, weight: 700, fill: colors.green });
text(70, 232, "Application développée · hébergement de production non attesté", { size: 20, fill: colors.muted });
text(1010, 199, "AGENT CLIENT · DÉCLARÉ PAR L'ÉQUIPE", { size: 25, weight: 700, fill: colors.purple });
text(1010, 232, "Solution complémentaire · export et connecteurs non examinés", { size: 20, fill: colors.muted });

edge("M245 380V465");
edge("M715 465V380");
edge("M480 590V685");
edge("M260 830V965");
edge("M700 830V965");
edge("M880 760H911V1265H880");
text(270, 427, "Utilisation interne", { size: 19, fill: colors.green });
text(735, 427, "Connexion employé", { size: 18, fill: colors.green });
text(500, 641, "REST · commandes métier", { size: 20, fill: colors.green });
lines(90, 885, ["SQL paramétré", "Commit + outbox"], { size: 20, fill: colors.green });
lines(540, 885, ["Photos privées", "via l'API"], { size: 20, fill: colors.green });

card({ x: 80, y: 270, w: 330, h: 110, title: ["Équipe interne"], detail: ["Exploitation · chauffeur"], kind: "people" });
card({ x: 550, y: 270, w: 330, h: 110, title: ["Microsoft Entra ID"], detail: ["Authentification"], icon: "entra-id" });
card({ x: 80, y: 465, w: 800, h: 125, title: ["Cockpit web · React / TypeScript"], detail: ["Tournées · colis · incidents · référentiels", "Synthèse vocale locale dans le navigateur"], kind: "browser" });
card({ x: 80, y: 685, w: 800, h: 145, title: ["API métier · Node.js / Express / TypeScript"], detail: ["Jetons Entra validés · rôles et habilitations · idempotence", "SQL transactionnel · API publique de suivi + snapshots SSE"], kind: "api" });
card({ x: 80, y: 965, w: 360, h: 155, title: ["SQL Database", "Microsoft Fabric"], detail: ["Colis · tournées · historique", "Schéma métier + cockpit"], icon: "fabric-sql-database" });
image("fabric", 383, 982, 30);
card({ x: 520, y: 965, w: 360, h: 155, title: ["Photos privées"], detail: ["Coffre local / volume", "Aucune URL publique", "Ce n'est pas Azure Blob"], kind: "lock" });
card({ x: 80, y: 1210, w: 800, h: 110, title: ["API événements · Azure Functions externe"], detail: ["Lecture à la demande · clé côté serveur · événements sur 48 h"], icon: "azure-functions" });

const d = { declared: true };
edge("M1400 380V465", d);
edge("M1260 610V650H995V1190", { ...d, arrow: false });
edge("M995 775H1020", d);
edge("M995 977H1020", d);
edge("M995 1190H1020", d);
edge("M1560 610V650H1855V1340", { ...d, arrow: false });
edge("M1855 775H1810", d);
edge("M1855 1190H1810", d);
edge("M1855 1340H1810", d);
edge("M1640 830V910", d);
text(1430, 428, "Conversation et suivi client", { size: 20, fill: colors.purple });
text(1488, 879, "Lecture SQL (1)", { size: 19, fill: colors.purple });
text(1120, 691, "Connaissances et calcul", { size: 19, fill: colors.purple });
text(1540, 691, "Données et actions", { size: 19, fill: colors.purple });

card({ x: 1150, y: 270, w: 500, h: 110, title: ["Client · site public R4T"], detail: ["Canal conversationnel annoncé"], kind: "browser", ...d });
card({ x: 1150, y: 465, w: 500, h: 145, title: ["Microsoft Copilot Studio"], detail: ["Agent de suivi et d'assistance", "Orchestration des capacités ci-dessous"], icon: "copilot-studio", ...d });
card({ x: 1020, y: 720, w: 340, h: 110, title: ["WorkIQ"], detail: ["Contexte Microsoft 365", "Périmètre à confirmer"], kind: "files", ...d });
card({ x: 1470, y: 720, w: 340, h: 110, title: ["Fabric Data Agent"], detail: ["Interrogation du suivi"], icon: "fabric-data-agent", ...d });
card({ x: 1020, y: 910, w: 340, h: 135, title: ["Fichiers statiques"], detail: ["Tarifs · accords de service", "Conditions d'indemnisation"], kind: "files", ...d });
card({ x: 1470, y: 910, w: 340, h: 135, title: ["SQL DB source (1)"], detail: ["Instance commune au", "Cockpit à confirmer"], kind: "database", ...d });
card({ x: 1020, y: 1130, w: 340, h: 120, title: ["SKILL métier"], detail: ["Catégorie du délai SLA", "Calcul de l'indemnité"], kind: "skill", ...d });
card({ x: 1470, y: 1130, w: 340, h: 120, title: ["Microsoft Dataverse"], detail: ["Création des dossiers", "de réclamation"], icon: "dataverse", ...d });
card({ x: 1470, y: 1290, w: 340, h: 100, title: ["Courriels (2)"], detail: ["Réponse · mode à confirmer"], kind: "mail", ...d });
lines(1025, 1306, ["(1) Aucune seconde base prescrite.", "(2) Connecteur et mode brouillon/", "envoi à confirmer."], { size: 18, fill: colors.muted });

edge("M65 1464H135", { arrow: false });
text(150, 1471, "Relation vérifiée dans le dépôt", { size: 20 });
edge("M650 1464H720", { declared: true, arrow: false });
text(735, 1471, "Relation déclarée · non vérifiée par export", { size: 20 });
text(1320, 1471, "État documentaire : 16 décembre 2026", { size: 20, fill: colors.muted });
text(65, 1517, "ETA indicative ≠ SLA contractuel · Le Data Agent n'exécute pas les commandes logistiques du Cockpit.", { size: 22, fill: colors.muted });
parts.push("</svg>");

const svg = `${parts.join("\n")}\n`;
await writeFile(new URL("r4t-architecture.svg", root), svg);
await sharp(Buffer.from(svg)).png().toFile(fileURLToPath(new URL("r4t-architecture.png", root)));
console.log("Diagram generated: specs/architecture/r4t-architecture.{svg,png}");
