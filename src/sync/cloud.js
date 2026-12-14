import { Storage } from "../lib/storage.js";

/* =========================================================================
   8b. CUENTA DE NUMO EN LA WEB (Supabase)
   Solo en la versión publicada fuera de Claude y con config.js completo.
   Se habla directo con la API (sin librerías). Cada fila de "numo_docs"
   tiene dueño, y las reglas de la base (RLS) hacen que cada persona lea
   y escriba solo las suyas. Expone la misma forma que la base de Claude
   (doc(ruta).get/set/delete/onSnapshot) para reusar todo Sync.
   ========================================================================= */
export const Cloud = {
  SESSION_KEY: "numo:session",
  session: null,
  refreshing: null,

  get config() {
    const c = window.NUMO_CONFIG;
    const url = String(c?.supabaseUrl ?? "").replace(/\/+$/, "");
    const okUrl = /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || /^http:\/\/localhost:\d+$/.test(url);
    return okUrl && typeof c.supabaseKey === "string" && c.supabaseKey.length > 20 ? { url, key: c.supabaseKey } : null;
  },
  /** Hay cuentas de Numo: estamos fuera de Claude y la app tiene su base configurada. */
  get enabled() {
    return typeof window.claude?.use !== "function" && Boolean(this.config);
  },
  get signedIn() {
    return Boolean(this.session?.refresh_token && this.session?.user?.id);
  },
  get email() {
    return this.session?.user?.email ?? "";
  },
  get isAnonymous() {
    return Boolean(this.session?.user?.anonymous);
  },
  /** Tu nombre guardado en la cuenta ("" si no tiene; undefined si todavía no lo consultamos). */
  get name() {
    return this.session?.user?.name;
  },
  /** Un nombre prolijo: sin espacios de más y hasta 30 letras, como los miembros de un grupo. */
  cleanName(value) {
    return String(value ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 30);
  },
  /** El nombre que se propone la primera vez: lo de antes de la @ del mail ("mateo.c" → "Mateo.c"). */
  suggestedName(email = this.email) {
    const local = String(email ?? "").split("@")[0];
    return this.cleanName(local.charAt(0).toUpperCase() + local.slice(1));
  },
  /** Trae tu nombre de la cuenta si todavía no lo sabemos (sesiones de antes de que existiera). */
  async loadName() {
    if (this.name !== undefined) return this.name;
    const user = await this.request("/auth/v1/user");
    this.keep({ ...this.session, user: { ...user, user_metadata: user?.user_metadata ?? {} } });
    return this.name;
  },
  /** Guarda tu nombre en la cuenta (metadata del usuario), así sirve en todos tus dispositivos. */
  async setName(value) {
    const name = this.cleanName(value);
    const user = await this.request("/auth/v1/user", { method: "PUT", body: { data: { name } } });
    this.keep({ ...this.session, user: { ...user, user_metadata: user?.user_metadata ?? { name } } });
    return this.name;
  },

  restore() {
    const saved = Storage.read(this.SESSION_KEY);
    this.session = saved?.refresh_token && saved?.user?.id ? saved : null;
  },

  keep(data) {
    if (!data) {
      this.session = null;
      Storage.remove(this.SESSION_KEY);
      return;
    }
    const expiresAt = Number(data.expires_at) || Math.floor(Date.now() / 1000) + (Number(data.expires_in) || 3600);
    this.session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: expiresAt,
      user: {
        id: data.user?.id ?? this.session?.user?.id,
        email: data.user?.email ?? this.session?.user?.email ?? "",
        // Entró sin cuenta (con un link para sumarse a un grupo): no tiene mail ni contraseña
        anonymous: Boolean(data.user?.is_anonymous ?? this.session?.user?.anonymous),
        // Tu nombre (metadata de la cuenta). Sin el dato todavía, queda sin definir y se consulta al necesitarlo.
        name: data.user?.user_metadata
          ? Cloud.cleanName(data.user.user_metadata.name)
          : data.user?.id && data.user.id !== this.session?.user?.id
            ? undefined
            : this.session?.user?.name,
      },
    };
    Storage.write(this.SESSION_KEY, this.session);
  },

  async request(path, { method = "GET", body, auth = true, headers = {} } = {}) {
    const { url, key } = this.config;
    const h = { apikey: key, "Content-Type": "application/json", ...headers };
    if (auth) h.Authorization = `Bearer ${await this.token()}`;
    let response;
    try {
      response = await fetch(url + path, {
        method,
        headers: h,
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
      });
    } catch {
      throw Object.assign(new Error("Sin conexión"), { code: "unavailable" });
    }
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!response.ok) {
      const code =
        response.status === 401
          ? "auth"
          : response.status === 429 || response.status >= 500
            ? "unavailable"
            : response.status === 413
              ? "quota_exceeded"
              : "rejected";
      throw Object.assign(
        new Error(data?.msg || data?.message || data?.error_description || `Error ${response.status}`),
        { code, status: response.status, reason: data?.error_code || data?.code || data?.error || "" },
      );
    }
    return data;
  },

  /** Token vigente; lo renueva un minuto antes de que venza. */
  async token() {
    if (!this.signedIn) throw Object.assign(new Error("Sin sesión"), { code: "auth" });
    if (Date.now() / 1000 > this.session.expires_at - 60) await this.refresh();
    return this.session.access_token;
  },

  refresh() {
    this.refreshing ??= this.request("/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      auth: false,
      body: { refresh_token: this.session.refresh_token },
    })
      .then(data => this.keep(data))
      .catch(error => {
        if (error.code !== "unavailable") {
          error.code = "auth";
        }
        throw error;
      })
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  },

  /** Lo que Supabase pide cuando está activada la verificación anti-robots (Turnstile). */
  captchaBody(captcha) {
    return captcha ? { gotrue_meta_security: { captcha_token: captcha } } : {};
  },

  async signUp(email, password, captcha = "") {
    const data = await this.request("/auth/v1/signup", {
      method: "POST",
      auth: false,
      body: { email, password, ...this.captchaBody(captcha) },
    });
    if (!data?.access_token)
      throw Object.assign(new Error("Falta confirmar el mail"), { code: "rejected", reason: "email_not_confirmed" });
    this.keep(data);
  },

  async signIn(email, password, captcha = "") {
    this.keep(
      await this.request("/auth/v1/token?grant_type=password", {
        method: "POST",
        auth: false,
        body: { email, password, ...this.captchaBody(captcha) },
      }),
    );
  },

  /**
   * Quien entró sin cuenta (antes se podía sumar a un grupo así; ahora hace falta una cuenta) guarda un mail y una contraseña: sigue siendo el mismo usuario, con todo lo suyo.
   * Con "Confirm email" apagado en Supabase el mail queda guardado en el acto, sin mandar nada.
   * Si estuviera prendido, Supabase manda un mail y la cuenta sigue sin mail hasta confirmarlo: se avisa.
   */
  async upgrade(email, password) {
    const user = await this.request("/auth/v1/user", { method: "PUT", body: { email, password } });
    if (user?.is_anonymous !== false || user?.email !== email)
      throw Object.assign(new Error("Falta confirmar el mail"), { code: "rejected", reason: "email_not_confirmed" });
    this.keep({ ...this.session, user });
  },

  /** Manda el mail con el link para elegir una contraseña nueva; el link vuelve a esta misma dirección. */
  async recover(email, captcha = "") {
    const back = encodeURIComponent(`${location.origin}/`);
    await this.request(`/auth/v1/recover?redirect_to=${back}`, {
      method: "POST",
      auth: false,
      body: { email, ...this.captchaBody(captcha) },
    });
  },

  /** Al volver del mail: el link trae una sesión, la guardamos para poder cambiar la contraseña. */
  async fromRecoveryLink(params) {
    const access = params.get("access_token");
    const user = await this.request("/auth/v1/user", { auth: false, headers: { Authorization: `Bearer ${access}` } });
    this.keep({
      access_token: access,
      refresh_token: params.get("refresh_token"),
      expires_in: params.get("expires_in"),
      expires_at: params.get("expires_at"),
      user,
    });
  },

  async setPassword(password) {
    await this.request("/auth/v1/user", { method: "PUT", body: { password } });
  },

  async signOut() {
    try {
      await this.request("/auth/v1/logout", { method: "POST" });
    } catch {
      /* igual se cierra en este dispositivo */
    }
    this.keep(null);
  },

  get userId() {
    return this.session?.user?.id ?? "";
  },

  /** Consulta una tabla de la base con la sintaxis de la API (PostgREST): rest("numo_groups", "select=*&id=eq.x"). */
  rest(table, query = "", options = {}) {
    return this.request(`/rest/v1/${table}${query ? `?${query}` : ""}`, options);
  },

  /** Llama a una función de la base (las de "security definer" en supabase/schema.sql). */
  rpc(name, args = {}) {
    return this.request(`/rest/v1/rpc/${name}`, { method: "POST", body: args });
  },

  /** Borra la cuenta y todas sus filas (función delete_my_account de la base). */
  async deleteAccount() {
    await this.request("/rest/v1/rpc/delete_my_account", { method: "POST", body: {} });
    this.keep(null);
  },

  /** Traduce los errores de entrar o crear la cuenta a algo que se entienda. */
  authMessage(error) {
    const reason = String(error?.reason ?? "");
    if (error?.code === "unavailable" && error?.status === 429)
      return "Demasiados intentos seguidos. Esperá unos minutos y probá de nuevo.";
    if (error?.code === "unavailable") return "No hay conexión con el servidor. Revisá internet y probá de nuevo.";
    if (reason === "invalid_credentials" || /invalid login/i.test(error?.message))
      return "El mail o la contraseña no coinciden.";
    if (reason === "user_already_exists" || /already registered/i.test(error?.message))
      return "Ese mail ya tiene cuenta. Tocá “Ya tengo cuenta” para entrar.";
    if (reason === "weak_password")
      return "La contraseña es muy débil: usá al menos 8 caracteres, mezclando letras y números.";
    if (reason === "email_address_invalid" || reason === "validation_failed")
      return "Revisá que el mail esté bien escrito.";
    if (reason === "email_not_confirmed")
      return "La cuenta necesita confirmar el mail, y eso todavía no está activado en Numo.";
    if (reason === "captcha_failed" || /captcha/i.test(error?.message))
      return "No pudimos comprobar que no sos un robot. Esperá a que aparezca el tilde de la verificación y probá de nuevo.";
    if (reason === "same_password") return "Esa es la misma contraseña que tenías: elegí otra.";
    if (reason === "signup_disabled") return "Por ahora no se pueden crear cuentas nuevas.";
    if (reason === "email_exists" || /already been registered/i.test(error?.message))
      return "Ese mail ya tiene cuenta. Usá otro, o entrá con ese mail (lo de esta sesión queda acá).";
    return "No se pudo. Probá de nuevo en un rato.";
  },

  /** Igual que la base de Claude: doc(ruta) con get, set, delete y onSnapshot. */
  db() {
    const uidFilter = () => `user_id=eq.${encodeURIComponent(this.session.user.id)}`;
    return {
      doc: path => {
        const id = path.split("/").pop();
        const where = () => `${uidFilter()}&doc=eq.${encodeURIComponent(id)}`;
        const get = async (select = "data") => {
          const rows = await this.request(`/rest/v1/numo_docs?select=${select}&${where()}`);
          const row = Array.isArray(rows) ? rows[0] : null;
          return {
            id,
            exists: Boolean(row),
            data: () => (select === "data" ? row?.data : row),
            metadata: { fromCache: false, hasPendingWrites: false },
          };
        };
        return {
          get: () => get(),
          set: data =>
            this.request("/rest/v1/numo_docs?on_conflict=user_id,doc", {
              method: "POST",
              headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
              body: { user_id: this.session.user.id, doc: id, data, updated_at: new Date().toISOString() },
            }),
          delete: () =>
            this.request(`/rest/v1/numo_docs?${where()}`, { method: "DELETE", headers: { Prefer: "return=minimal" } }),
          /** Sin conexión permanente: mira cada 20 s (solo con la app a la vista) y al volver a abrirla. */
          onSnapshot: (next, fail) => {
            let stopped = false;
            const check = async () => {
              if (stopped || document.visibilityState !== "visible") return;
              try {
                next(await get("meta:data->meta"));
              } catch (error) {
                fail?.(error);
              }
            };
            const timer = setInterval(check, 20000);
            const onVisible = () => {
              if (document.visibilityState === "visible") check();
            };
            document.addEventListener("visibilitychange", onVisible);
            addEventListener("focus", onVisible);
            return () => {
              stopped = true;
              clearInterval(timer);
              document.removeEventListener("visibilitychange", onVisible);
              removeEventListener("focus", onVisible);
            };
          },
        };
      },
    };
  },
};
