import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Schema } from "../../src/core/schema.js";
import { Shared } from "../../src/core/shared.js";
import { Cloud } from "../../src/sync/cloud.js";
import { SharedCloud } from "../../src/sync/shared-cloud.js";
import { Sync } from "../../src/sync/sync.js";

const OWNER = "00000000-0000-0000-0000-00000000000a";
const ANA = "00000000-0000-0000-0000-00000000000b";
const G = "11111111-1111-1111-1111-111111111111";

const group = (extra = {}) =>
  Schema.sharedEvent({
    id: G,
    name: "Viaje",
    currency: "ARS",
    personal: "auto",
    members: [
      { id: "m1", name: "Mateo" },
      { id: "m2", name: "Ana" },
    ],
    items: [
      {
        id: "i1",
        description: "Nafta",
        amount: 100,
        payers: [{ m: "m1", amount: 100 }],
        split: { mode: "equal", among: ["m1", "m2"] },
        by: OWNER,
      },
      {
        id: "i2",
        description: "Asado",
        amount: 50,
        payers: [{ m: "m2", amount: 50 }],
        split: { mode: "equal", among: ["m1", "m2"] },
        by: ANA,
      },
    ],
    payments: [],
    cloud: {
      role: "guest",
      me: "m2",
      accounts: [
        { member: "m1", role: "owner", user: OWNER },
        { member: "m2", role: "guest", user: ANA },
      ],
    },
    ...extra,
  });

let calls;
beforeEach(() => {
  calls = [];
  Cloud.session = { user: { id: ANA } };
  vi.spyOn(Cloud, "rest").mockImplementation(async (table, query, options = {}) => {
    calls.push([options.method ?? "GET", table, query, options.body]);
    return [];
  });
  vi.spyOn(Cloud, "rpc").mockImplementation(async (name, args) => {
    calls.push(["RPC", name, args]);
  });
  SharedCloud.reset();
});
afterEach(() => {
  vi.restoreAllMocks();
  Cloud.session = null;
});

describe("permisos en un grupo compartido", () => {
  it("el dueño puede todo; un invitado solo lo que cargó él", () => {
    const ev = group();
    expect(Shared.me(ev)).toBe("m2");
    expect(Shared.isOwner(ev)).toBe(false);
    expect(Shared.canEdit(ev, ev.items[0])).toBe(false);
    expect(Shared.canEdit(ev, ev.items[1])).toBe(true);
    expect(Shared.stamp(ev)).toEqual({ by: ANA });
    const mine = group({ cloud: { role: "owner", me: "m1", accounts: [] } });
    expect(Shared.canEdit(mine, mine.items[1])).toBe(true);
  });

  it("un grupo que no se compartió sigue como siempre", () => {
    const local = Schema.sharedEvent({ ...group(), cloud: undefined });
    expect(local.cloud).toBeUndefined();
    expect(Shared.isOwner(local)).toBe(true);
    expect(Shared.stamp(local)).toEqual({});
  });
});

describe("sincronización de grupos compartidos", () => {
  it("compartir manda el grupo y sus movimientos, y tu «core» guarda solo lo tuyo", async () => {
    const ev = group({ cloud: undefined });
    await SharedCloud.share(ev, "m1");
    const [kind, name, args] = calls[0];
    expect([kind, name]).toEqual(["RPC", "numo_share_group"]);
    expect(args.me).toBe("m1");
    expect(args.data).toEqual({ name: "Viaje", date: ev.date, currency: "ARS", dolar: "bolsa", members: ev.members });
    expect(args.entries.map(e => [e.id, e.kind])).toEqual([
      ["i1", "item"],
      ["i2", "item"],
    ]);
    expect(args.entries[0].data.by).toBeUndefined();
    const state = Schema.normalize({ version: 2, shared: [group()] });
    expect(Sync.split(state).get("core").shared).toEqual([
      { id: G, shared: true, personal: "auto", categoryId: "comida" },
    ]);
  });

  it("sube solo lo que cambió, nunca lo ajeno, y borra lo que sacaste", async () => {
    const ev = group();
    SharedCloud.known.add(G);
    SharedCloud.written.set(`${G}|meta`, JSON.stringify(SharedCloud.meta(ev)));
    for (const it of ev.items) SharedCloud.written.set(`${G}|${it.id}`, JSON.stringify(SharedCloud.entryData(it)));
    SharedCloud.written.set(`${G}|viejo`, "{}");
    const state = { shared: [ev] };
    ev.items[0].amount = 999; // lo del dueño: un invitado no lo sube
    ev.items[1].amount = 60; // lo suyo: sí
    ev.items.push({ ...ev.items[1], id: "i3", description: "Nuevo", by: ANA });
    ev.name = "Otro nombre"; // los datos del grupo los cambia solo el dueño
    expect(SharedCloud.pending(state)).toBe(true);
    await SharedCloud.push(state);
    const writes = calls.filter(c => c[0] !== "GET").map(c => [c[0], c[1], c[3]?.id ?? c[2]]);
    expect(writes).toEqual([
      ["POST", "numo_group_entries", "i2"],
      ["POST", "numo_group_entries", "i3"],
      ["DELETE", "numo_group_entries", `group_id=eq.${G}&id=eq.viejo`],
    ]);
    expect(calls.find(c => c[3]?.id === "i3")[3].created_by).toBe(ANA);
  });

  it("si un grupo ya no está: el dueño lo borra, un invitado sale", async () => {
    SharedCloud.known.add(G);
    await SharedCloud.push({ shared: [] });
    expect(calls.map(c => [c[0], c[1]])).toEqual([
      ["DELETE", "numo_groups"],
      ["DELETE", "numo_group_members"],
    ]);
    expect(SharedCloud.known.size).toBe(0);
  });

  it("al leer arma el grupo con tu rol, quién sos y quién cargó cada cosa", async () => {
    Cloud.rest.mockImplementation(async table => {
      if (table === "numo_group_members" && calls.push(1) === 1)
        return [{ group_id: G, member_id: "m2", role: "guest" }];
      if (table === "numo_groups") return [{ id: G, owner: OWNER, data: SharedCloud.meta(group()) }];
      if (table === "numo_group_members")
        return [
          { group_id: G, user_id: OWNER, member_id: "m1", role: "owner", joined_at: "a" },
          { group_id: G, user_id: ANA, member_id: "m2", role: "guest", joined_at: "b" },
        ];
      return [
        { group_id: G, id: "i1", kind: "item", created_by: OWNER, data: SharedCloud.entryData(group().items[0]) },
      ];
    });
    const [raw] = await SharedCloud.loadAll([{ id: G, shared: true, personal: "auto", categoryId: "salud" }]);
    const ev = Schema.sharedEvent(raw);
    expect(ev.cloud).toMatchObject({ role: "guest", me: "m2" });
    expect(ev.cloud.accounts.map(a => a.member)).toEqual(["m1", "m2"]);
    expect(ev.items[0].by).toBe(OWNER);
    expect([ev.personal, ev.categoryId]).toEqual(["auto", "salud"]);
    expect(SharedCloud.pending({ shared: [ev] })).toBe(false);
  });
});
