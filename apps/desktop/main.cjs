/**
 * FORDIV Gestion — application Windows.
 *
 * Enveloppe Electron autour de la même application web, servie localement via app://fordiv
 * (aucun réseau nécessaire). La base locale (IndexedDB) est conservée dans le dossier
 * utilisateur de l'application.
 *
 * Quand ce PC est le POSTE PRINCIPAL, un petit serveur HTTP écoute sur le Wi-Fi local
 * (port 47820, comme GS Envol) : les téléphones FORDIV s'y synchronisent. Le contenu est
 * chiffré par l'application avec le code d'association ; ce processus ne fait que transmettre
 * chaque requête à la page, qui détient la base.
 */
const { app, BrowserWindow, Menu, ipcMain, net, protocol, shell } = require("electron");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const WEB_DIR = path.join(__dirname, "web");
const LAN_PORT = 47820;
const MAX_BODY = 60 * 1024 * 1024;

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
let server = null;
let nextId = 1;
const pending = new Map();

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) out.push(a.address);
  }
  return out;
}

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
}

function forwardToPage(urlPath, body) {
  return new Promise((resolve) => {
    if (!win || win.isDestroyed()) return resolve({ status: 503, body: "FORDIV n'est pas prêt" });
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve({ status: 504, body: "Délai dépassé" });
    }, 60_000);
    pending.set(id, (reply) => {
      clearTimeout(timer);
      resolve(reply);
    });
    win.webContents.send("hub-request", id, urlPath, body);
  });
}

ipcMain.on("hub-response", (_e, id, reply) => {
  const done = pending.get(id);
  if (done) {
    pending.delete(id);
    done(reply);
  }
});

function startHub() {
  if (server) return Promise.resolve({ ok: true });
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      cors(res);
      const urlPath = (req.url || "/").split("?")[0];
      if (req.method === "OPTIONS") return res.writeHead(204).end();
      if (req.method === "GET" && urlPath === "/fordiv/hello") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ app: "fordiv", name: os.hostname() }));
      }
      if (req.method === "POST" && urlPath === "/fordiv/sync") {
        const chunks = [];
        let size = 0;
        req.on("data", (c) => {
          size += c.length;
          if (size > MAX_BODY) req.destroy();
          else chunks.push(c);
        });
        req.on("end", async () => {
          const reply = await forwardToPage(urlPath, Buffer.concat(chunks).toString("utf8"));
          res.writeHead(reply.status, { "Content-Type": "text/plain; charset=utf-8" });
          res.end(reply.body);
        });
        return;
      }
      res.writeHead(404).end();
    });
    s.on("error", (err) => {
      resolve({ ok: false, error: err.code === "EADDRINUSE" ? "Le port 47820 est déjà utilisé (FORDIV déjà ouvert ?)" : String(err.message) });
    });
    s.listen(LAN_PORT, "0.0.0.0", () => {
      server = s;
      resolve({ ok: true });
    });
  });
}

function stopHub() {
  return new Promise((resolve) => {
    if (!server) return resolve();
    server.close(() => resolve());
    server = null;
  });
}

ipcMain.handle("get-addresses", () => lanAddresses());
ipcMain.handle("start-hub", () => startHub());
ipcMain.handle("stop-hub", () => stopHub());

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: "FORDIV Gestion",
    backgroundColor: "#ffffff",
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: { contextIsolation: true, sandbox: false, preload: path.join(__dirname, "preload.cjs") },
  });
  win.loadURL("app://fordiv/index.html");
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
}

app.whenReady().then(() => {
  protocol.handle("app", (req) => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(WEB_DIR, decodeURIComponent(pathname)));
    if (!file.startsWith(WEB_DIR)) return new Response("Interdit", { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  Menu.setApplicationMenu(null);
  createWindow();
  app.on("second-instance", () => {
    if (win.isMinimized()) win.restore();
    win.focus();
  });
});

app.on("window-all-closed", () => {
  void stopHub();
  app.quit();
});
