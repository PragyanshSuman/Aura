// Where this copy of Aura finds its server (accounts at api/, the small proxies at proxy/).
// Normally that's the same address the app is served from. To run the app from one place and
// the server from another, set <meta name="aura-server" content="https://…/"> in index.html
// (and list the app's address in the server's AURA_ORIGINS).
const configured = document.querySelector('meta[name="aura-server"]')?.content?.trim();
export const SERVER = new URL(configured || ".", document.baseURI);
export const serverUrl = (path) => new URL(path, SERVER).href;
