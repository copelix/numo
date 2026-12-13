import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Store } from "../../src/core/store.js";
import { Sync } from "../../src/sync/sync.js";

const CORE = join(process.cwd(), "src/core");
const SYNC = join(process.cwd(), "src/sync");

describe("la lógica (src/core) no depende de la interfaz", () => {
  it("ningún archivo de core importa pantallas, formularios, componentes ni la app", () => {
    const leaks = readdirSync(CORE)
      .filter(name => name.endsWith(".js"))
      .flatMap(name =>
        [...readFileSync(join(CORE, name), "utf8").matchAll(/from "\.\.\/(ui|views|forms|app)\/[^"]+"/g)].map(
          m => `${name}: ${m[0]}`,
        ),
      );
    expect(leaks).toEqual([]);
  });

  it("el estado avisa y redibuja por lo que le conecta la interfaz", () => {
    const calls = [];
    const before = Store.ui;
    Store.ui = { render: () => calls.push("render"), notify: message => calls.push(message) };
    Store.state = { meta: {}, expenses: [] };
    Store.commitWithUndo("Borrado", state => state.expenses.push(1));
    Store.ui = before;
    expect(calls).toEqual(["render", "Borrado"]);
  });
});

describe("la sincronización (src/sync) tampoco depende de la interfaz", () => {
  it("ningún archivo de sync importa pantallas, formularios, componentes ni la app", () => {
    const leaks = readdirSync(SYNC)
      .filter(name => name.endsWith(".js"))
      .flatMap(name =>
        [...readFileSync(join(SYNC, name), "utf8").matchAll(/from "\.\.\/(ui|views|forms|app)\/[^"]+"/g)].map(
          m => `${name}: ${m[0]}`,
        ),
      );
    expect(leaks).toEqual([]);
  });

  it("si se cierra la sesión, avisa y ofrece entrar de nuevo por lo que le conecta la interfaz", () => {
    const calls = [];
    const before = Sync.ui;
    const fallback = Sync.fallbackToLocal;
    Sync.fallbackToLocal = () => {};
    Sync.ui = {
      ...before,
      notify: (message, options) => {
        calls.push(message, options.actionLabel);
        options.onAction();
      },
      login: () => calls.push("login"),
    };
    try {
      Sync.sessionLost();
    } finally {
      Sync.ui = before;
      Sync.fallbackToLocal = fallback;
    }
    expect(calls).toEqual([
      "Tu sesión se cerró. Entrá de nuevo para seguir guardando en tu cuenta.",
      "Entrar",
      "login",
    ]);
  });
});
