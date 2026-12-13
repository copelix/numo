import { Forms } from "./index.js";
import { html } from "../lib/html.js";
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
