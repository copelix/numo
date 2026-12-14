import { afterEach, describe, expect, it, vi } from "vitest";
import { Schema } from "../../src/core/schema.js";
import { PAY_FIELDS, Shared } from "../../src/core/shared.js";
import { Cloud } from "../../src/sync/cloud.js";
import { SharedUI } from "../../src/ui/shared-ui.js";

const group = (members, extra = {}) =>
  Schema.sharedEvent({
    id: "g1",
    name: "Viaje",
    currency: "ARS",
    members,
    items: [],
    payments: [],
    ...extra,
  });

describe("datos para cobrar: lo guardado antes sigue en su campo nuevo", () => {
  // Así se guardaban antes: alias de Mercado Pago, usuario de Venmo y Zelle
  const before = [
    { id: "m1", name: "Yo", pay: { mp: "mateo.c.mp", venmo: "@mateo", zelle: "mateo@mail.com" } },
    { id: "m2", name: "Ana", pay: { zelle: "+54 9 11 5555-0000" } },
    { id: "m3", name: "Leo" },
  ];

  it("las claves no cambian, así que el grupo guardado (local o de Supabase) se lee igual", () => {
    const ev = group(before);
    expect(ev.members[0].pay).toEqual({ mp: "mateo.c.mp", venmo: "@mateo", zelle: "mateo@mail.com" });
    expect(ev.members[1].pay).toEqual({ zelle: "+54 9 11 5555-0000" });
    expect(ev.members[2].pay).toBeUndefined();
    // Volver a normalizarlo (por ejemplo, al bajarlo de la base) no pierde nada
    expect(group(structuredClone(ev.members)).members).toEqual(ev.members);
  });

  it("cada clave vieja va al campo nuevo que le corresponde, en este orden", () => {
    expect(PAY_FIELDS).toEqual([
      { key: "mp", label: "Alias, CBU o CVU" },
      { key: "venmo", label: "PayPal o Venmo" },
      { key: "zelle", label: "Mail o celular" },
    ]);
  });

  it("al saldar se ven con los nombres nuevos, cada uno con su botón de copiar", () => {
    const ev = group(before);
    const div = document.createElement("div");
    div.innerHTML = String(SharedUI.payDetails(ev.members[0]));
    const rows = [...div.querySelectorAll("li")].map(li => [
      li.querySelector(".muted").textContent,
      li.querySelector(".pay-details__value").textContent,
      li.querySelector("button").getAttribute("data-id"),
    ]);
    expect(rows).toEqual([
      ["Alias, CBU o CVU", "mateo.c.mp", "mateo.c.mp"],
      ["PayPal o Venmo", "@mateo", "@mateo"],
      ["Mail o celular", "mateo@mail.com", "mateo@mail.com"],
    ]);
  });

  it("los vacíos no se muestran", () => {
    const ev = group(before);
    const div = document.createElement("div");
    div.innerHTML = String(SharedUI.payDetails(ev.members[1]));
    expect([...div.querySelectorAll("li .muted")].map(x => x.textContent)).toEqual(["Mail o celular"]);
    expect(String(SharedUI.payDetails(ev.members[2]))).toBe("");
    expect(String(SharedUI.payDetails({ name: "X", pay: { mp: "  " } }))).toBe("");
  });
});

describe("tu nombre en los grupos", () => {
  const owned = (name, extra = {}) =>
    group(
      [
        { id: "m1", name },
        { id: "m2", name: "Ana" },
      ],
      { cloud: { role: "owner", me: "m1", accounts: [] }, ...extra },
    );

  it("cambia “Yo” por tu nombre en los grupos compartidos de los que sos dueño", () => {
    const state = { shared: [owned("Yo"), owned(" yo ")] };
    expect(Shared.applyMyName(state, "Mateo")).toBe(2);
    expect(state.shared.map(g => g.members[0].name)).toEqual(["Mateo", "Mateo"]);
    expect(state.shared[0].members[1].name).toBe("Ana");
  });

  it("respeta un nombre escrito a mano, los grupos solo tuyos y los de otro dueño", () => {
    const guest = group(
      [
        { id: "m1", name: "Ana" },
        { id: "m2", name: "Yo" },
      ],
      { cloud: { role: "guest", me: "m2", accounts: [] } },
    );
    const local = group([
      { id: "m1", name: "Yo" },
      { id: "m2", name: "Ana" },
    ]);
    const state = { shared: [owned("Mateíto"), guest, local] };
    expect(Shared.applyMyName(state, "Mateo")).toBe(0);
    expect(state.shared[0].members[0].name).toBe("Mateíto");
    expect(state.shared[1].members[1].name).toBe("Yo");
    expect(state.shared[2].members[0].name).toBe("Yo");
  });

  it("si cambiás tu nombre desde Cuenta, se actualiza donde estaba el anterior", () => {
    const state = { shared: [owned("Mateo"), owned("Mati")] };
    expect(Shared.applyMyName(state, "Mateo C", "Mateo")).toBe(1);
    expect(state.shared.map(g => g.members[0].name)).toEqual(["Mateo C", "Mati"]);
  });

  it("un nombre vacío no cambia nada", () => {
    const state = { shared: [owned("Yo")] };
    expect(Shared.applyMyName(state, "   ")).toBe(0);
    expect(state.shared[0].members[0].name).toBe("Yo");
  });
});

describe("tu nombre en la cuenta (metadata del usuario en Supabase)", () => {
  const session = user => ({ access_token: "a", refresh_token: "r", expires_in: 3600, user });
  afterEach(() => {
    Cloud.keep(null);
    vi.unstubAllGlobals();
    delete window.NUMO_CONFIG;
  });

  it("se lee de la metadata al entrar; sin el dato, queda por consultar", () => {
    Cloud.keep(session({ id: "u1", email: "mateo.c@mail.com", user_metadata: { name: "  Mateo  " } }));
    expect(Cloud.name).toBe("Mateo");
    Cloud.keep(session({ id: "u1", email: "mateo.c@mail.com", user_metadata: {} }));
    expect(Cloud.name).toBe("");
    // Al renovar la sesión de la misma persona sin metadata, se conserva lo que ya sabíamos
    Cloud.keep(session({ id: "u1", email: "mateo.c@mail.com", user_metadata: { name: "Mateo" } }));
    Cloud.keep(session({ id: "u1", email: "mateo.c@mail.com" }));
    expect(Cloud.name).toBe("Mateo");
    // Otra persona sin metadata: no sabemos su nombre todavía
    Cloud.keep(session({ id: "u2", email: "ana@mail.com" }));
    expect(Cloud.name).toBeUndefined();
  });

  it("propone lo de antes de la @ y deja el nombre prolijo", () => {
    expect(Cloud.suggestedName("mateo.c@mail.com")).toBe("Mateo.c");
    expect(Cloud.suggestedName("")).toBe("");
    expect(Cloud.cleanName("  Ana   María  ")).toBe("Ana María");
    expect(Cloud.cleanName("x".repeat(40))).toHaveLength(30);
  });

  it("guardarlo manda el nombre en data, como pide Supabase", async () => {
    window.NUMO_CONFIG = { supabaseUrl: "https://abc.supabase.co", supabaseKey: "k".repeat(30) };
    Cloud.keep({ ...session({ id: "u1", email: "m@mail.com" }), expires_at: Math.floor(Date.now() / 1000) + 3600 });
    const fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(init.body);
      return new Response(JSON.stringify({ id: "u1", email: "m@mail.com", user_metadata: body.data }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetch);
    await expect(Cloud.setName("  Mateo  ")).resolves.toBe("Mateo");
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://abc.supabase.co/auth/v1/user");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ data: { name: "Mateo" } });
    expect(Cloud.name).toBe("Mateo");
  });
});
