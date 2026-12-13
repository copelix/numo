import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Store } from "../../src/core/store.js";

const CORE = join(process.cwd(), "src/core");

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
