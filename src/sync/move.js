import { CONFIG } from "../config.js";
import { Storage } from "../lib/storage.js";

/* =========================================================================
   MUDANZA DE DIRECCIÓN: numo-finanzas.netlify.app → numo.net.ar
   El navegador guarda los datos por dirección. Quien usaba Numo sin cuenta
   tiene todo en la dirección vieja: con un toque lo llevamos a la nueva.
   Los datos viajan en el "#" del link, que nunca sale del navegador
   (no llega a ningún servidor). No viaja la sesión: quien tiene cuenta
   entra con su mail y la nube le devuelve todo.
   ========================================================================= */
export const Move = {
  OLD_HOST: "numo-finanzas.netlify.app",
  NEW_ORIGIN: "https://numo.net.ar",
  /** Lo que se lleva: los datos de la app y el tema. Nada de sesiones ni cachés. */
  KEYS: [CONFIG.cacheKey, ...CONFIG.legacyStorageKeys, "numo:theme"],
  PATTERN: /^#\/?mudanza\/([zj])\.([A-Za-z0-9_-]+)$/,
  /** Qué pasó al llegar con un link de mudanza: "imported", "kept" (ya había datos) o null. */
  result: null,

  isOldHome() {
    return location.hostname === this.OLD_HOST;
  },

  collect() {
    const out = {};
    for (const key of this.KEYS) {
      const value = Storage.read(key);
      if (value != null) out[key] = value;
    }
    // la copia del navegador no queda atada a la cuenta de la dirección vieja
    if (out[CONFIG.cacheKey]) out[CONFIG.cacheKey] = { ...out[CONFIG.cacheKey], uid: null };
    return out;
  },

  async encode(data) {
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    if (typeof CompressionStream === "function") {
      const zipped = await new Response(
        new Response(bytes).body.pipeThrough(new CompressionStream("deflate-raw")),
      ).arrayBuffer();
      return `z.${toBase64Url(new Uint8Array(zipped))}`;
    }
    return `j.${toBase64Url(bytes)}`;
  },

  async decode(kind, text) {
    const bytes = fromBase64Url(text);
    const raw =
      kind === "z"
        ? await new Response(new Response(bytes).body.pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()
        : bytes;
    return JSON.parse(new TextDecoder().decode(raw));
  },

  /** En la dirección vieja: arma el link con los datos y abre la nueva. */
  async go() {
    const payload = await this.encode(this.collect());
    Storage.write("numo:movedAt", Date.now());
    location.assign(`${this.NEW_ORIGIN}/#/mudanza/${payload}`);
  },

  /**
   * En la dirección nueva, antes de leer la copia del navegador: si llegó un link de mudanza,
   * guarda esos datos. Solo si acá todavía no hay nada propio, para no pisar nada.
   */
  async capture() {
    const match = this.PATTERN.exec(location.hash);
    if (!match) return;
    history.replaceState(null, "", location.pathname + location.search); // el link no queda en la barra
    if (this.isOldHome()) return;
    try {
      const data = await this.decode(match[1], match[2]);
      if (!data || typeof data !== "object" || Array.isArray(data)) return;
      if (hasOwnData(Storage.read(CONFIG.cacheKey)?.state)) {
        this.result = "kept";
        return;
      }
      for (const key of this.KEYS) if (key in data) Storage.write(key, data[key]);
      this.result = "imported";
    } catch (error) {
      console.warn("No se pudo leer el link de mudanza", error);
    }
  },
};

function hasOwnData(state) {
  if (!state || typeof state !== "object") return false;
  return ["subscriptions", "expenses", "incomes", "goals", "installments", "shared"].some(
    list => Array.isArray(state[list]) && state[list].some(item => item && !item.demo),
  );
}

function toBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(text) {
  const bin = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
