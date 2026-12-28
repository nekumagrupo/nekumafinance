const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const sourceDir = path.join(root, "outputs", "finance-pwa");
const outputDir = path.join(root, "outputs", "finance-pwa-online");
const version = process.env.DEPLOY_VERSION || buildVersion();

const publicFiles = [
  "index.html",
  "home.css",
  "home.js",
  "app.html",
  "admin.html",
  "admin.css",
  "admin.js",
  "privacy.html",
  "terms.html",
  "como-usar.html",
  "clean.html",
  "app.js",
  "i18n.js",
  "dashboard.js",
  "metamask.js",
  "binance.js",
  "assistant-help.js",
  "assistant.js",
  "styles.css",
  "service-worker.js",
  "manifest.webmanifest",
  "supabase-config.js",
  "_headers",
  "_redirects"
];

const publicDirs = ["assets"];

main();

function main() {
  if (process.env.CASA_BOARD_PREVIEW === "1") casaBoardStagingConfig();
  assertPathInside(outputDir, path.join(root, "outputs"));
  assertExists(sourceDir);

  resetOutputDir();
  fs.mkdirSync(outputDir, { recursive: true });

  publicFiles.forEach(copyPublicFile);
  publicDirs.forEach(copyPublicDir);
  writeDeployInfo();

  console.log(`Deploy pronto em ${relative(outputDir)}`);
  console.log(`Versao PWA: ${version}`);
}

function resetOutputDir() {
  try {
    fs.rmSync(outputDir, { recursive: true, force: true });
  } catch (error) {
    if (!["EBUSY", "EPERM"].includes(error.code) || !fs.existsSync(outputDir)) throw error;
    for (const entry of fs.readdirSync(outputDir)) {
      const target = path.join(outputDir, entry);
      assertPathInside(target, outputDir);
      fs.rmSync(target, { recursive: true, force: true });
    }
  }
}

function copyPublicFile(fileName) {
  const source = path.join(sourceDir, fileName);
  const target = path.join(outputDir, fileName);
  assertExists(source);

  const content = fs.readFileSync(source, "utf8");
  fs.writeFileSync(target, withVersion(fileName, content), "utf8");
}

function copyPublicDir(dirName) {
  const source = path.join(sourceDir, dirName);
  const target = path.join(outputDir, dirName);
  assertExists(source);
  fs.cpSync(source, target, { recursive: true });
}

function casaBoardStagingConfig() {
  const url = "https://ycqyoctdzotqxdlzcgzv.supabase.co";
  const anonKey = process.env.CASA_BOARD_SUPABASE_ANON_KEY || "";
  try {
    const payload = JSON.parse(Buffer.from(anonKey.split(".")[1], "base64url").toString());
    if (payload.role !== "anon" || payload.ref !== "ycqyoctdzotqxdlzcgzv") throw new Error();
  } catch {
    throw new Error("CASA Board preview: configure a chave anon publica do Supabase Staging (nunca service_role nem producao).");
  }
  return {url,anonKey,enableSignup:false};
}

function withVersion(fileName, content) {
  if (fileName === "supabase-config.js" && process.env.CASA_BOARD_PREVIEW === "1") {
    return "window.PONTE_SUPABASE_CONFIG = " + JSON.stringify(casaBoardStagingConfig(), null, 2) + ";\n";
  }
  if (fileName === "metamask.js") {
    return content.replace(/metamask-connect\.js\?v=\d+/g, `metamask-connect.js?v=${version}`);
  }
  if (["index.html", "app.html", "admin.html", "privacy.html", "terms.html", "como-usar.html"].includes(fileName)) {
    return content
      .replace(/styles\.css\?v=\d+/g, `styles.css?v=${version}`)
      .replace(/home\.(css|js)\?v=\d+/g, (match, extension) => `home.${extension}?v=${version}`)
      .replace(/admin\.(css|js)\?v=\d+/g, (match, extension) => `admin.${extension}?v=${version}`)
      .replace(/i18n\.js\?v=\d+/g, `i18n.js?v=${version}`)
      .replace(/service-worker\.js\?v=\d+/g, `service-worker.js?v=${version}`)
      .replace(/supabase-config\.js\?v=\d+/g, `supabase-config.js?v=${version}`)
      .replace(/dashboard\.js\?v=\d+/g, `dashboard.js?v=${version}`)
      .replace(/metamask\.js\?v=\d+/g, `metamask.js?v=${version}`)
      .replace(/binance\.js\?v=\d+/g, `binance.js?v=${version}`)
      .replace(/assistant-help\.js\?v=\d+/g, `assistant-help.js?v=${version}`)
      .replace(/assistant\.js\?v=\d+/g, `assistant.js?v=${version}`)
      .replace(/app\.js\?v=\d+/g, `app.js?v=${version}`);
  }

  if (fileName === "app.js") {
    const versioned = content.replace(/service-worker\.js\?v=\d+/g, `service-worker.js?v=${version}`);
    // Explicit staging-only opt-in. Normal builds stay byte-for-byte unchanged.
    if (process.env.CASA_BOARD_PREVIEW !== "1") return versioned;
    const integrationDir = path.join(root, "integrations", "casa-ai-board");
    const projection = fs.readFileSync(path.join(integrationDir, "projection.cjs"), "utf8")
      .replace(/^if \(typeof module[^\n]*\n?/m, "");
    const bridge = fs.readFileSync(path.join(integrationDir, "nekuma-bridge.js"), "utf8");
    if (!/\}\)\(\);\s*$/.test(versioned)) throw new Error("CASA Board: unexpected Nekuma closure");
    return versioned.replace(/\}\)\(\);\s*$/, () => "\n{\n" + projection + "\n" + bridge + "\n}\n})();\n");
  }

  if (fileName === "service-worker.js") {
    return content
      .replace(/nekuma-finance-v\d+/g, `nekuma-finance-v${version}`)
      .replace(/home\.(css|js)\?v=\d+/g, (match, extension) => `home.${extension}?v=${version}`)
      .replace(/i18n\.js\?v=\d+/g, `i18n.js?v=${version}`)
      .replace(/binance\.js\?v=\d+/g, `binance.js?v=${version}`)
      .replace(/assistant-help\.js\?v=\d+/g, `assistant-help.js?v=${version}`)
      .replace(/assistant\.js\?v=\d+/g, `assistant.js?v=${version}`)
      .replace(/dashboard\.js\?v=\d+/g, `dashboard.js?v=${version}`)
      .replace(/metamask\.js\?v=\d+/g, `metamask.js?v=${version}`)
      .replace(/styles\.css\?v=\d+/g, `styles.css?v=${version}`)
      .replace(/supabase-config\.js\?v=\d+/g, `supabase-config.js?v=${version}`)
      .replace(/app\.js\?v=\d+/g, `app.js?v=${version}`);
  }

  return content;
}

function writeDeployInfo() {
  const info = {
    app: "Nekuma Finance",
    version,
    generatedAt: new Date().toISOString(),
    site: "https://nekuma-finance.pages.dev/"
  };
  fs.writeFileSync(path.join(outputDir, "deploy-info.json"), `${JSON.stringify(info, null, 2)}\n`, "utf8");
}

function buildVersion() {
  const now = new Date();
  const parts = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, "0"),
    String(now.getUTCDate()).padStart(2, "0"),
    String(now.getUTCHours()).padStart(2, "0"),
    String(now.getUTCMinutes()).padStart(2, "0"),
    String(now.getUTCSeconds()).padStart(2, "0")
  ];
  return parts.join("");
}

function assertExists(targetPath) {
  if (!fs.existsSync(targetPath)) {
    throw new Error(`Arquivo ou pasta nao encontrado: ${relative(targetPath)}`);
  }
}

function assertPathInside(targetPath, parentPath) {
  const target = path.resolve(targetPath);
  const parent = path.resolve(parentPath);
  const relativePath = path.relative(parent, target);
  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    throw new Error(`Caminho de saida invalido: ${target}`);
  }
}

function relative(targetPath) {
  return path.relative(root, targetPath).replace(/\\/g, "/");
}
