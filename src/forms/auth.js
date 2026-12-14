import { App } from "../app/app.js";
import { Forms } from "./index.js";
import { Shared } from "../core/shared.js";
import { Store } from "../core/store.js";
import { html } from "../lib/html.js";
import { Storage } from "../lib/storage.js";
import { $ } from "../lib/utils.js";
import { Captcha } from "../sync/captcha.js";
import { Cloud } from "../sync/cloud.js";
import { Sync } from "../sync/sync.js";
import { Field } from "../ui/fields.js";
import { Modal } from "../ui/modal.js";
import { Toast } from "../ui/toast.js";

/** Lo que trajo el link del mail para cambiar la contraseña (se lee antes de que arranque la app). */
let recovery = null;
/** La verificación anti-robots de la ventana abierta (una por ventana). */
let captcha = Captcha.mount(null);
/** En este dispositivo ya preguntamos "¿Cómo te llamás?" a esta cuenta (se pregunta una sola vez). */
const NAME_ASKED_KEY = "numo:name-asked";

/** Pone tu nombre en tus grupos compartidos (solo si alguno tiene "Yo" o tu nombre anterior). */
function applyMyName(name, previous = "") {
  if (!name || Shared.applyMyName({ shared: structuredClone(Store.state.shared) }, name, previous) === 0) return;
  Store.commit(state => {
    Shared.applyMyName(state, name, previous);
  });
}

export const AuthForms = {
  /** Crear cuenta o entrar (solo en la web con cuentas de Numo). */
  auth(mode = "signup") {
    if (!Cloud.enabled) return;
    const signup = mode === "signup";
    Modal.open({
      title: signup ? "Crear tu cuenta" : "Entrar a tu cuenta",
      description: signup
        ? "Gratis. Tus datos quedan guardados y los ves en todos tus dispositivos. Solo vos podés verlos."
        : "Con el mail y la contraseña de tu cuenta de Numo.",
      submitLabel: signup ? "Crear cuenta" : "Entrar",
      body: html`<div class="form-grid">
        ${Field.input({ label: "Mail", name: "email", type: "email", required: true, autocomplete: "email", inputmode: "email", autocapitalize: "off", spellcheck: "false", maxlength: 254, full: true })}
        ${Field.input({
          label: "Contraseña",
          name: "password",
          type: "password",
          required: true,
          minlength: 8,
          maxlength: 72,
          autocomplete: signup ? "new-password" : "current-password",
          full: true,
          hint: signup ? "Al menos 8 caracteres. Si te la olvidás, la cambiás con un mail." : "",
        })}
        <div class="captcha field--full" data-captcha hidden></div>
        <p class="form-error field--full" role="alert" data-auth-error></p>
        ${signup ? "" : html`<p class="auth-switch field--full"><button type="button" class="link-btn" data-auth-forgot>¿Olvidaste tu contraseña?</button></p>`}
        <p class="auth-switch field--full">${signup ? "¿Ya tenés cuenta? " : "¿Todavía no tenés? "}<button type="button" class="link-btn" data-auth-switch>${signup ? "Ya tengo cuenta" : "Crear una"}</button></p>
      </div>`,
      focus: 'input[name="email"]',
      onReady: form => {
        captcha = Captcha.mount($("[data-captcha]", form), signup ? "signup" : "login");
        $("[data-auth-switch]", form).addEventListener("click", () => Forms.auth(signup ? "login" : "signup"));
        $("[data-auth-forgot]", form)?.addEventListener("click", () =>
          Forms.forgotPassword($('input[name="email"]', form).value),
        );
      },
      onSubmit: (data, form) => {
        const button = $('button[type="submit"]', form.closest("dialog"));
        const error = $("[data-auth-error]", form);
        if (button.disabled) return false;
        button.disabled = true;
        button.textContent = signup ? "Creando…" : "Entrando…";
        error.textContent = "";
        const email = data.email.trim().toLowerCase();
        const check = captcha;
        if (check.active) button.textContent = "Verificando…";
        check
          .token()
          .then(token => {
            button.textContent = signup ? "Creando…" : "Entrando…";
            return signup ? Cloud.signUp(email, data.password, token) : Cloud.signIn(email, data.password, token);
          })
          .finally(() => check.reset())
          .then(() => {
            Modal.close("submit");
            return Sync.signedIn();
          })
          .catch(err => {
            if (!form.isConnected) return;
            error.textContent = Cloud.authMessage(err);
            button.disabled = false;
            button.textContent = signup ? "Crear cuenta" : "Entrar";
          });
        return false;
      },
    });
  },

  /** Pedir el mail para elegir una contraseña nueva. */
  forgotPassword(email = "") {
    if (!Cloud.enabled) return;
    Modal.open({
      title: "Recuperar la contraseña",
      description: "Te mandamos un mail con un link para elegir una contraseña nueva.",
      submitLabel: "Mandarme el mail",
      body: html`<div class="form-grid">
        ${Field.input({ label: "Mail de tu cuenta", name: "email", type: "email", required: true, autocomplete: "email", inputmode: "email", autocapitalize: "off", spellcheck: "false", maxlength: 254, full: true, value: email })}
        <div class="captcha field--full" data-captcha hidden></div>
        <p class="form-error field--full" role="alert" data-auth-error></p>
      </div>`,
      focus: 'input[name="email"]',
      onReady: form => {
        captcha = Captcha.mount($("[data-captcha]", form), "recover");
      },
      onSubmit: (data, form) => {
        const button = $('button[type="submit"]', form.closest("dialog"));
        const error = $("[data-auth-error]", form);
        if (button.disabled) return false;
        button.disabled = true;
        button.textContent = "Mandando…";
        error.textContent = "";
        const check = captcha;
        if (check.active) button.textContent = "Verificando…";
        check
          .token()
          .then(token => {
            button.textContent = "Mandando…";
            return Cloud.recover(data.email.trim().toLowerCase(), token);
          })
          .finally(() => check.reset())
          .then(() => {
            Modal.close("submit");
            Toast.show("Listo. Si hay una cuenta con ese mail, te llegó un link (mirá también en spam).", {
              duration: 8000,
            });
          })
          .catch(err => {
            if (!form.isConnected) return;
            error.textContent = Cloud.authMessage(err);
            button.disabled = false;
            button.textContent = "Mandarme el mail";
          });
        return false;
      },
    });
  },

  /** Antes de arrancar: si se llegó desde el mail de recuperación, guardar lo que trae el link y limpiarlo. */
  captureRecoveryLink() {
    if (!/[#&](type=recovery|error_code=)/.test(location.hash)) return;
    const params = new URLSearchParams(location.hash.replace(/^#\/?/, ""));
    history.replaceState(null, "", location.pathname + location.search);
    if (params.get("error_code") || params.get("error")) recovery = { error: true };
    else if (params.get("type") === "recovery" && params.get("access_token") && params.get("refresh_token"))
      recovery = { params };
  },

  /** Con la app lista: entrar con el link y pedir la contraseña nueva. */
  async resumeRecovery() {
    const pending = recovery;
    recovery = null;
    if (!pending || !Cloud.enabled) return;
    if (pending.error) {
      Toast.show("Ese link ya venció o ya se usó. Pedí otro desde Entrar → ¿Olvidaste tu contraseña?", {
        duration: 8000,
      });
      return;
    }
    try {
      await Cloud.fromRecoveryLink(pending.params);
      await Sync.signedIn();
    } catch {
      Toast.show("No se pudo abrir el link. Pedí otro desde Entrar → ¿Olvidaste tu contraseña?", { duration: 8000 });
      return;
    }
    this.newPassword();
  },

  /** Tenés una cuenta de Numo con mail: tu nombre se guarda ahí. Sin cuenta, todo sigue con "Yo". */
  hasAccount: () => Sync.provider === "numo" && Cloud.signedIn && !Cloud.isAnonymous,

  /**
   * Tu nombre de la cuenta, para tu miembro en los grupos. Si la cuenta no tiene uno, lo pide una
   * sola vez ("¿Cómo te llamás?"). Devuelve "" sin cuenta, sin conexión o si dejás la pregunta para después.
   */
  async myName() {
    if (!this.hasAccount()) return "";
    try {
      await Cloud.loadName();
    } catch {
      return "";
    }
    if (Cloud.name) {
      applyMyName(Cloud.name);
      return Cloud.name;
    }
    if (Storage.read(NAME_ASKED_KEY) === Cloud.userId) return "";
    Storage.write(NAME_ASKED_KEY, Cloud.userId);
    return this.editName({ first: true });
  },

  /** "¿Cómo te llamás?" o cambiar tu nombre desde Cuenta. Devuelve el nombre guardado, o "" si se cerró. */
  editName({ first = false } = {}) {
    return new Promise(resolve => {
      let saved = "";
      Modal.open({
        title: first ? "¿Cómo te llamás?" : "Tu nombre",
        description:
          "Es como te ven los demás en los grupos compartidos. Se guarda en tu cuenta y sirve en todos tus dispositivos.",
        cancelLabel: first ? "Ahora no" : "Cancelar",
        body: html`<div class="form-grid">
          ${Field.input({ label: "Tu nombre", name: "name", value: Cloud.name || Cloud.suggestedName(), required: true, maxlength: 30, autocomplete: "given-name", full: true })}
          <p class="form-error field--full" role="alert" data-name-error></p>
        </div>`,
        focus: 'input[name="name"]',
        onClose: () => resolve(saved),
        onSubmit: (data, form) => {
          const button = $('button[type="submit"]', form.closest("dialog"));
          const error = $("[data-name-error]", form);
          const name = Cloud.cleanName(data.name);
          if (button.disabled) return false;
          if (!name) {
            error.textContent = "Escribí tu nombre.";
            return false;
          }
          const previous = Cloud.name ?? "";
          button.disabled = true;
          error.textContent = "";
          Cloud.setName(name)
            .then(value => {
              saved = value;
              applyMyName(value, previous);
              Modal.close("submit");
              Toast.show(`Listo: te ven como ${value} en los grupos compartidos.`);
              App.render();
            })
            .catch(err => {
              if (!form.isConnected) return;
              error.textContent =
                err?.code === "unavailable"
                  ? "Sin conexión: probá de nuevo en un rato."
                  : "No se pudo guardar. Probá de nuevo en un rato.";
              button.disabled = false;
            });
          return false;
        },
      });
    });
  },

  newPassword() {
    Modal.open({
      title: "Elegí tu contraseña nueva",
      description: `Para tu cuenta ${Cloud.email}.`,
      submitLabel: "Guardar contraseña",
      body: html`<div class="form-grid">
        ${Field.input({ label: "Contraseña nueva", name: "password", type: "password", required: true, minlength: 8, maxlength: 72, autocomplete: "new-password", full: true, hint: "Al menos 8 caracteres." })}
        <p class="form-error field--full" role="alert" data-auth-error></p>
      </div>`,
      focus: 'input[name="password"]',
      onSubmit: (data, form) => {
        const button = $('button[type="submit"]', form.closest("dialog"));
        const error = $("[data-auth-error]", form);
        if (button.disabled) return false;
        button.disabled = true;
        button.textContent = "Guardando…";
        error.textContent = "";
        Cloud.setPassword(data.password)
          .then(() => {
            Modal.close("submit");
            Toast.show("Listo: ya podés entrar con tu contraseña nueva.");
          })
          .catch(err => {
            if (!form.isConnected) return;
            error.textContent = Cloud.authMessage(err);
            button.disabled = false;
            button.textContent = "Guardar contraseña";
          });
        return false;
      },
    });
  },
};
