import { beforeEach, describe, expect, it } from "vitest";
import { CONFIG } from "../../src/config.js";
import { Storage } from "../../src/lib/storage.js";
import { Move } from "../../src/sync/move.js";

const state = (items = []) => ({
  version: 2,
  subscriptions: items,
  expenses: [],
  incomes: [],
  goals: [],
  installments: [],
  shared: [],
});

beforeEach(() => {
  localStorage.clear();
  Move.result = null;
  history.replaceState(null, "", "/");
});

async function arriveWith(data) {
  const payload = await Move.encode(data);
  history.replaceState(null, "", `/#/mudanza/${payload}`);
  await Move.capture();
}

describe("mudanza de dirección", () => {
  it("lleva los datos y el tema, pero no la sesión ni la cuenta", () => {
    Storage.write(CONFIG.cacheKey, { uid: "abc", state: state([{ id: "s1", name: "Netflix" }]) });
    Storage.write("numo:theme", "light");
    Storage.write("numo:session", { refresh_token: "secreto", user: { id: "abc" } });
    const data = Move.collect();
    expect(data[CONFIG.cacheKey].uid).toBeNull();
    expect(data[CONFIG.cacheKey].state.subscriptions[0].name).toBe("Netflix");
    expect(data["numo:theme"]).toBe("light");
    expect(JSON.stringify(data)).not.toContain("secreto");
  });

  it("el link ida y vuelta devuelve lo mismo", async () => {
    const data = { [CONFIG.cacheKey]: { uid: null, state: state([{ id: "s1", name: "Spotify ñandú 💸" }]) } };
    const payload = await Move.encode(data);
    expect(payload).toMatch(/^[zj]\.[A-Za-z0-9_-]+$/);
    const [kind, text] = payload.split(".");
    expect(await Move.decode(kind, text)).toEqual(data);
  });

  it("en la dirección nueva guarda los datos si todavía no había nada", async () => {
    await arriveWith({ [CONFIG.cacheKey]: { uid: null, state: state([{ id: "s1", name: "Netflix" }]) } });
    expect(Move.result).toBe("imported");
    expect(Storage.read(CONFIG.cacheKey).state.subscriptions[0].name).toBe("Netflix");
    expect(location.hash).toBe("");
  });

  it("no pisa datos que ya existen en la dirección nueva", async () => {
    Storage.write(CONFIG.cacheKey, { uid: null, state: state([{ id: "x", name: "Lo mío" }]) });
    await arriveWith({ [CONFIG.cacheKey]: { uid: null, state: state([{ id: "s1", name: "Otro" }]) } });
    expect(Move.result).toBe("kept");
    expect(Storage.read(CONFIG.cacheKey).state.subscriptions[0].name).toBe("Lo mío");
  });

  it("los datos de ejemplo no cuentan como propios", async () => {
    Storage.write(CONFIG.cacheKey, { uid: null, state: state([{ id: "d", name: "Ejemplo", demo: true }]) });
    await arriveWith({ [CONFIG.cacheKey]: { uid: null, state: state([{ id: "s1", name: "Netflix" }]) } });
    expect(Move.result).toBe("imported");
  });

  it("solo guarda las claves conocidas, nunca otras", async () => {
    await arriveWith({ "numo:session": { refresh_token: "ajeno" }, [CONFIG.cacheKey]: { uid: null, state: state() } });
    expect(Storage.read("numo:session")).toBeNull();
  });

  it("un link roto no rompe nada", async () => {
    history.replaceState(null, "", "/#/mudanza/z.basura");
    await Move.capture();
    expect(Move.result).toBeNull();
    expect(location.hash).toBe("");
  });
});
