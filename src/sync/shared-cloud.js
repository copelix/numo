import { Cloud } from "./cloud.js";

/* =========================================================================
   GRUPOS COMPARTIDOS ENTRE CUENTAS (Supabase)
   Un grupo compartido no vive en tu documento "core": vive en tres tablas que
   ven todos sus miembros (ver supabase/schema.sql):
     numo_groups         nombre, fecha, moneda, tipo de dólar y miembros (lo cambia el dueño)
     numo_group_members  qué cuenta es qué miembro, y con qué rol
     numo_group_entries  una fila por gasto o pago, con quién la cargó
   En tu "core" queda solo lo tuyo de cada grupo (si tu parte entra a tus gastos y
   con qué categoría). Se sube solo lo que cambió, fila por fila: si dos personas
   cargan a la vez, no se pisan. Las reglas de la base deciden quién puede qué.
   ========================================================================= */
export const SharedCloud = {
  /** Lo último que se leyó o se escribió de cada fila: "<grupo>|meta" o "<grupo>|<id>" → JSON. */
  written: new Map(),
  /** Grupos compartidos que se leyeron de la base (para saber cuáles se borraron o dejaste). */
  known: new Set(),

  /** Lo que es del grupo (lo ven todos), sin lo que es tuyo. */
  meta: ev => ({ name: ev.name, date: ev.date, currency: ev.currency, dolar: ev.dolar, members: ev.members }),
  entryData(entry) {
    const { by: _, ...data } = entry;
    return data;
  },
  /** Lo tuyo de un grupo compartido, que sí va en tu "core". */
  stub: ev => ({
    id: ev.id,
    shared: true,
    personal: ev.personal,
    categoryId: ev.categoryId,
    ...(ev.expenseId ? { expenseId: ev.expenseId } : {}),
  }),

  reset() {
    this.written.clear();
    this.known.clear();
  },

  /**
   * Lee todos los grupos compartidos de los que sos miembro. `mine` son tus datos de cada
   * grupo que estaban en tu "core" (si tu parte entra a tus gastos, la categoría).
   */
  async loadAll(mine = []) {
    const uid = Cloud.userId;
    const memberships = await Cloud.rest("numo_group_members", `select=group_id,member_id,role&user_id=eq.${uid}`);
    this.reset();
    if (!memberships?.length) return [];
    const list = `in.(${memberships.map(m => m.group_id).join(",")})`;
    const [groups, members, entries] = await Promise.all([
      Cloud.rest("numo_groups", `select=id,owner,data&id=${list}`),
      Cloud.rest("numo_group_members", `select=group_id,user_id,member_id,role,joined_at&group_id=${list}`),
      Cloud.rest("numo_group_entries", `select=group_id,id,kind,created_by,data&group_id=${list}`),
    ]);
    return (groups ?? []).map(row => {
      const me = memberships.find(m => m.group_id === row.id);
      const own = mine.find(x => x.id === row.id) ?? {};
      const rows = (entries ?? []).filter(e => e.group_id === row.id);
      const pick = kind =>
        rows
          .filter(e => e.kind === kind)
          .map(e => ({ ...e.data, id: e.id, ...(e.created_by ? { by: e.created_by } : {}) }));
      this.known.add(row.id);
      this.written.set(`${row.id}|meta`, JSON.stringify(row.data));
      for (const e of rows) this.written.set(`${row.id}|${e.id}`, JSON.stringify(e.data));
      return {
        ...row.data,
        id: row.id,
        items: pick("item"),
        payments: pick("payment"),
        personal: own.personal ?? "off",
        categoryId: own.categoryId,
        ...(own.expenseId ? { expenseId: own.expenseId } : {}),
        cloud: {
          role: me.role,
          me: me.member_id,
          accounts: (members ?? [])
            .filter(m => m.group_id === row.id)
            .map(m => ({ member: m.member_id, role: m.role, user: m.user_id, joined: m.joined_at })),
        },
      };
    });
  },

  /**
   * "Compartir": pasa un grupo tuyo a las tablas compartidas. Quedás como dueño y como el
   * miembro que eras ("vos"). Todo lo cargado queda a tu nombre.
   */
  async share(ev, me) {
    const entries = [
      ...ev.items.map(it => ({ id: it.id, kind: "item", data: this.entryData(it) })),
      ...ev.payments.map(p => ({ id: p.id, kind: "payment", data: this.entryData(p) })),
    ];
    await Cloud.rpc("numo_share_group", { group_id: ev.id, data: this.meta(ev), me, entries });
    this.known.add(ev.id);
    this.written.set(`${ev.id}|meta`, JSON.stringify(this.meta(ev)));
    for (const e of entries) this.written.set(`${ev.id}|${e.id}`, JSON.stringify(e.data));
  },

  /**
   * Sube lo que cambió de los grupos compartidos: los datos del grupo (si sos el dueño) y los
   * gastos y pagos de a uno. Si un grupo ya no está: si eras el dueño se borra; si no, salís.
   */
  async push(state) {
    const uid = Cloud.userId;
    const present = new Set();
    for (const ev of state.shared.filter(g => g.cloud)) {
      present.add(ev.id);
      const owner = ev.cloud.role === "owner";
      const metaJson = JSON.stringify(this.meta(ev));
      if (owner && this.written.get(`${ev.id}|meta`) !== metaJson) {
        await Cloud.rest("numo_groups", `id=eq.${ev.id}`, {
          method: "PATCH",
          headers: { Prefer: "return=minimal" },
          body: { data: this.meta(ev), updated_at: new Date().toISOString() },
        });
        this.written.set(`${ev.id}|meta`, metaJson);
      }
      const current = new Map([
        ...ev.items.map(it => [it.id, { kind: "item", entry: it }]),
        ...ev.payments.map(p => [p.id, { kind: "payment", entry: p }]),
      ]);
      for (const [id, { kind, entry }] of current) {
        const json = JSON.stringify(this.entryData(entry));
        if (this.written.get(`${ev.id}|${id}`) === json) continue;
        if (!owner && entry.by && entry.by !== uid) continue; // no es tuyo: la base no te deja
        await Cloud.rest("numo_group_entries", "on_conflict=group_id,id", {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: {
            group_id: ev.id,
            id,
            kind,
            created_by: entry.by || uid,
            data: this.entryData(entry),
            updated_at: new Date().toISOString(),
          },
        });
        this.written.set(`${ev.id}|${id}`, json);
      }
      for (const key of [...this.written.keys()]) {
        const [group, id] = key.split("|");
        if (group !== ev.id || id === "meta" || current.has(id)) continue;
        await Cloud.rest("numo_group_entries", `group_id=eq.${group}&id=eq.${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: { Prefer: "return=minimal" },
        });
        this.written.delete(key);
      }
    }
    for (const group of [...this.known]) {
      if (present.has(group)) continue;
      // Si eras el dueño, se borra para todos; si no, salís vos (la base decide cuál aplica)
      await Cloud.rest("numo_groups", `id=eq.${group}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
      await Cloud.rest("numo_group_members", `group_id=eq.${group}&user_id=eq.${uid}`, {
        method: "DELETE",
        headers: { Prefer: "return=minimal" },
      });
      this.known.delete(group);
      for (const key of [...this.written.keys()]) if (key.startsWith(`${group}|`)) this.written.delete(key);
    }
  },

  /* ---------- Links para sumarse y miembros (parte B) ---------- */

  /** El dueño genera el link del grupo (cancela el anterior). El token se ve solo esta vez. */
  async createInvite(groupId) {
    const rows = await Cloud.rpc("numo_create_invite", { g: groupId });
    const row = Array.isArray(rows) ? rows[0] : rows;
    return { token: row.token, expiresAt: row.expires_at, maxUses: row.max_uses };
  },
  revokeInvites(groupId) {
    return Cloud.rpc("numo_revoke_invites", { g: groupId });
  },
  /** El link activo del grupo, si hay (solo lo ve el dueño): vencimiento y cuántas veces se usó. */
  async activeInvite(groupId) {
    const rows = await Cloud.rest(
      "numo_group_invites",
      `select=expires_at,max_uses,uses&group_id=eq.${groupId}&revoked=is.false&order=created_at.desc&limit=1`,
    );
    const row = rows?.[0];
    if (!row || Date.parse(row.expires_at) < Date.now() || row.uses >= row.max_uses) return null;
    return { expiresAt: row.expires_at, maxUses: row.max_uses, uses: row.uses };
  },
  /** Antes de sumarse: nombre del grupo, sus miembros y cuáles ya tienen cuenta. */
  preview(token) {
    return Cloud.rpc("numo_preview_invite", { token });
  },
  /** Sumarse como un miembro que todavía no tiene cuenta, o como alguien nuevo (con su nombre). */
  join(token, { member = null, name = null } = {}) {
    return Cloud.rpc("numo_join_group", { token, member, name });
  },
  /** Cada uno carga sus propios datos para que le paguen. */
  async setMyPay(groupId, pay) {
    await Cloud.rpc("numo_set_my_pay", { g: groupId, pay });
  },
  /** El dueño saca a alguien que se sumó con su cuenta (lo que cargó queda en el grupo). */
  removeMember(groupId, userId) {
    return Cloud.rest("numo_group_members", `group_id=eq.${groupId}&user_id=eq.${userId}`, {
      method: "DELETE",
      headers: { Prefer: "return=minimal" },
    });
  },
  /** Recuerda los datos del grupo como ya guardados (después de cambiarlos con una función de la base). */
  markMeta(ev) {
    this.written.set(`${ev.id}|meta`, JSON.stringify(this.meta(ev)));
  },
  /** Mensaje para los errores de los links y de sumarse. */
  joinMessage(error) {
    const msg = String(error?.message ?? "");
    if (msg.includes("invite_expired")) return "Este link venció. Pedile uno nuevo a quien te invitó.";
    if (msg.includes("invite_used_up"))
      return "Este link ya se usó para todas las personas del grupo. Pedile uno nuevo.";
    if (msg.includes("invite_invalid"))
      return "Este link no existe o lo cancelaron. Pedile uno nuevo a quien te invitó.";
    if (msg.includes("member_taken"))
      return "Esa persona ya se sumó desde otra cuenta. Elegí otra, o sumate como alguien nuevo.";
    if (msg.includes("name_invalid")) return "Escribí tu nombre (hasta 30 letras).";
    if (msg.includes("group_full")) return "El grupo ya tiene 20 personas, que es el máximo.";
    if (error?.code === "unavailable") return "Sin conexión. Probá de nuevo en un rato.";
    return "No se pudo. Probá de nuevo en un rato.";
  },

  /** ¿Hay algo de los grupos compartidos que todavía no se subió? */
  pending(state) {
    for (const ev of state.shared.filter(g => g.cloud)) {
      if (this.written.get(`${ev.id}|meta`) !== JSON.stringify(this.meta(ev)) && ev.cloud.role === "owner") return true;
      for (const e of [...ev.items, ...ev.payments])
        if (this.written.get(`${ev.id}|${e.id}`) !== JSON.stringify(this.entryData(e))) return true;
    }
    return false;
  },
};
