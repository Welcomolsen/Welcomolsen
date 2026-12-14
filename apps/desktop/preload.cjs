// Pont sécurisé entre la page FORDIV et le PC (adresses réseau, serveur Wi-Fi du poste principal).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("fordivDesktop", {
  isDesktop: true,
  getAddresses: () => ipcRenderer.invoke("get-addresses"),
  startHub: () => ipcRenderer.invoke("start-hub"),
  stopHub: () => ipcRenderer.invoke("stop-hub"),
  onHubRequest: (handler) => {
    ipcRenderer.removeAllListeners("hub-request");
    ipcRenderer.on("hub-request", async (_e, id, urlPath, body) => {
      let reply;
      try {
        reply = await handler(urlPath, body);
      } catch (err) {
        reply = { status: 500, body: String((err && err.message) || err) };
      }
      ipcRenderer.send("hub-response", id, reply);
    });
  },
});
