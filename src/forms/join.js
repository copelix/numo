import { App } from "../app/app.js";
import { Router } from "../app/router.js";
import { UIState } from "../app/state.js";
import { Shared } from "../core/shared.js";
import { SharedPersonal } from "../core/shared-personal.js";
import { Store } from "../core/store.js";
import { Forms } from "./index.js";
import { attrs, html } from "../lib/html.js";
import { Storage } from "../lib/storage.js";
import { $ } from "../lib/utils.js";
import { Cloud } from "../sync/cloud.js";
import { SharedCloud } from "../sync/shared-cloud.js";
import { Sync } from "../sync/sync.js";
import { Field } from "../ui/fields.js";
import { Modal } from "../ui/modal.js";
import { Toast } from "../ui/toast.js";

/** El link para sumarse que llegó y todavía no se usó (sobrevive a entrar o crear la cuenta). */
const PENDING = "numo:join";
const longDate = iso => new Date(iso).toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long" });
const openGroup = id => {
  UIState.sharedId = id;
  Router.go("compartido");
  App.render();
};

export const JoinForms = {
  /** Link de "#/unirse/<token>" al abrir la app: se guarda y se sigue apenas la app está lista. */
  captureJoinLink() {
    const match = /^#\/?unirse\/([A-Za-z0-9]{20,80})$/.exec(location.hash);
    if (!match) return;
    Storage.write(PENDING, match[1]);
    history.replaceState(null, "", location.pathname + location.search);
  },

  resumeJoin() {
    const token = Storage.read(PENDING);
    if (token) setTimeout(() => this.joinGroup(token), 0);
  },

  /** Sumarse a un grupo con un link: entrar con tu cuenta (o crear una), mirar el grupo y elegir quién sos. */
  async joinGroup(token) {
    if (!Cloud.enabled) {
      Storage.remove(PENDING);
      Toast.show("Para sumarte a un grupo, abrí el link en la web de Numo.");
      return;
    }
    if (!Cloud.signedIn) {
      const choice = await Modal.choose({
        title: "Te invitaron a un grupo de Numo",
        message:
          "Para ver el grupo y cargar gastos necesitás una cuenta de Numo. Es gratis y te lleva un minuto; al entrar te sumás al grupo.",
        options: [
          { value: "login", label: "Ya tengo cuenta" },
          { value: "signup", label: "Crear cuenta", variant: "primary" },
        ],
      });
      // Al entrar o crear la cuenta, Sync sigue con el link guardado
      if (choice === "login" || choice === "signup") return Forms.auth(choice);
      return Storage.remove(PENDING);
    }
    let info;
    try {
      info = await SharedCloud.preview(token);
    } catch (error) {
      Storage.remove(PENDING);
      Modal.confirm({
        title: "No pudimos sumarte",
        message: SharedCloud.joinMessage(error),
        confirmLabel: "Entendido",
      });
      return;
    }
    if (info.already) {
      Storage.remove(PENDING);
      await Sync.pullShared({ force: true });
      openGroup(info.group_id);
      return;
    }
    const free = info.members.filter(m => !m.taken);
    Modal.open({
      title: `Sumarte a “${info.name}”`,
      description: "¿Quién sos en el grupo? Así Numo sabe qué parte de los gastos es tuya.",
      submitLabel: "Sumarme",
      body: html`<div class="form-grid">
        <fieldset class="field field--full split-box" style="border-top:0;padding-top:0"><legend>Soy…</legend>
          ${free.map(
            (m, i) =>
              html`<label class="check"><input type="radio" name="who" value="${m.id}"${attrs({ checked: i === 0 })}><span>${m.name}</span></label>`,
          )}
          <label class="check"><input type="radio" name="who" value=""${attrs({ checked: !free.length })}><span>Otra persona</span></label>
        </fieldset>
        <div class="field--full" data-new-name${attrs({ hidden: Boolean(free.length) })}>
          ${Field.input({ label: "Tu nombre", name: "name", value: Cloud.name ?? "", maxlength: 30, autocomplete: "given-name", full: true })}
        </div>
        ${Field.checkbox({ label: "Sumar mi parte a mis gastos (entra sola en estadísticas y presupuestos)", name: "personal", checked: true })}
        <p class="form-error field--full" role="alert" data-join-error></p>
      </div>`,
      onReady: form => {
        const sync = () => {
          const other = !$('input[name="who"]:checked', form)?.value;
          $("[data-new-name]", form).hidden = !other;
          $('input[name="name"]', form).required = other;
        };
        form.addEventListener("change", sync);
        sync();
      },
      onClose: reason => {
        if (reason !== "submit") Storage.remove(PENDING);
      },
      onSubmit: (data, form) => {
        const button = $('button[type="submit"]', form.closest("dialog"));
        if (button.disabled) return false;
        button.disabled = true;
        SharedCloud.join(token, data.who ? { member: data.who } : { name: data.name.trim() })
          .then(async groupId => {
            Storage.remove(PENDING);
            Modal.close("submit");
            // Los grupos de antes se ponen al día ahora, así este respeta lo que elegiste en el tilde
            if (!Store.state.settings.sharedAutoJoined) Store.commit(state => SharedPersonal.adoptJoined(state));
            await Sync.pullShared({ force: true });
            // Igual que para quien crea el grupo: tu parte entra sola en tus gastos, salvo que la destildes
            if (data.personal === "on")
              Store.commit(state => {
                const group = state.shared.find(g => g.id === groupId);
                if (!group) return;
                group.personal = "auto";
                SharedPersonal.sync(state);
              });
            openGroup(groupId);
            Toast.show(`Te sumaste a “${info.name}”.`);
          })
          .catch(error => {
            button.disabled = false;
            $("[data-join-error]", form).textContent = SharedCloud.joinMessage(error);
          });
        return false;
      },
    });
  },

  /** El dueño genera el link para invitar (vence a los 7 días y sirve para tantas personas como miembros). */
  async sharedInvite(groupId) {
    const ev = Shared.find(groupId);
    if (!ev?.cloud || !Shared.isOwner(ev)) return;
    let invite;
    try {
      invite = await SharedCloud.createInvite(groupId);
    } catch (error) {
      Toast.show(SharedCloud.joinMessage(error));
      return;
    }
    const link = `${location.origin}${location.pathname}#/unirse/${invite.token}`;
    Modal.open({
      title: `Invitar a “${ev.name}”`,
      description:
        "Mandá este link por WhatsApp o donde quieras. Quien lo abra entra con su cuenta de Numo (o crea una gratis) y queda en el grupo.",
      body: html`<div class="form-grid">
        <div class="field field--full"><span>Link</span>
          <div class="invite-link"><input class="input" readonly value="${link}" aria-label="Link para sumarse" data-invite-link>
          <button type="button" class="btn btn--compact" data-action="copy-text" data-id="${link}">Copiar</button></div>
        </div>
        <p class="small muted field--full">Vence el ${longDate(invite.expiresAt)} y sirve para hasta ${invite.maxUses} personas. Quien lo tenga ve los nombres, los montos y los datos para pagar del grupo: mandalo solo a la gente del grupo. Si lo perdés, generá otro: el anterior deja de andar.</p>
      </div>`,
      actions: [
        { value: "revoke", label: "Cancelar el link" },
        ...(navigator.share ? [{ value: "share", label: "Compartir" }] : []),
        { value: "done", label: "Listo", variant: "primary" },
      ],
      onReady: form => $("[data-invite-link]", form).addEventListener("focus", e => e.target.select()),
      onClose: async reason => {
        if (reason === "share") {
          try {
            await navigator.share({ title: ev.name, text: `Sumate a “${ev.name}” en Numo`, url: link });
          } catch {
            /* lo cerró: no pasa nada */
          }
        }
        if (reason === "revoke") {
          try {
            await SharedCloud.revokeInvites(groupId);
            Toast.show("Cancelaste el link: ya no sirve para sumarse.");
          } catch (error) {
            Toast.show(SharedCloud.joinMessage(error));
          }
        }
      },
    });
  },

  /** Un invitado deja el grupo: deja de verlo (lo que cargó queda para los demás). */
  async leaveGroup(groupId) {
    const ev = Shared.find(groupId);
    if (!ev?.cloud) return;
    const ok = await Modal.confirm({
      title: `Salir de “${ev.name}”`,
      message:
        "Vas a dejar de ver el grupo y tu parte deja de sumarse a tus gastos. Lo que cargaste queda para los demás. Para volver, te tienen que mandar un link nuevo.",
      confirmLabel: "Salir del grupo",
      danger: true,
    });
    if (!ok) return;
    Store.commit(state => {
      state.shared = state.shared.filter(g => g.id !== groupId);
      SharedPersonal.sync(state);
    });
    Router.go("compartidos");
    Toast.show(`Saliste de “${ev.name}”.`);
  },

  /** El dueño saca a alguien que se sumó con su cuenta. */
  async removeSharedAccount(groupId, userId) {
    const ev = Shared.find(groupId);
    const account = ev?.cloud?.accounts.find(a => a.user === userId);
    if (!account || !Shared.isOwner(ev)) return;
    const who = Shared.name(ev, account.member);
    const ok = await Modal.confirm({
      title: `Sacar a ${who}`,
      message: `${who} deja de ver el grupo. Lo que cargó queda, y sigue figurando como miembro para las cuentas. Si querés que vuelva, mandale un link nuevo.`,
      confirmLabel: "Sacar",
      danger: true,
    });
    if (!ok) return;
    try {
      await SharedCloud.removeMember(groupId, userId);
    } catch (error) {
      Toast.show(SharedCloud.joinMessage(error));
      return;
    }
    Store.commit(state => {
      const g = state.shared.find(x => x.id === groupId);
      g.cloud.accounts = g.cloud.accounts.filter(a => a.user !== userId);
    });
    Toast.show(`${who} ya no está en el grupo.`);
  },

  /** Quien entró sin cuenta guarda un mail y una contraseña, para no perder el acceso. */
  upgradeAccount() {
    Modal.open({
      title: "Guardar tu acceso con un mail",
      description:
        "Seguís siendo la misma cuenta, con tus grupos y tus datos. Así podés entrar desde otro dispositivo.",
      submitLabel: "Guardar",
      body: html`<div class="form-grid">
        ${Field.input({ label: "Mail", name: "email", type: "email", required: true, autocomplete: "email", inputmode: "email", autocapitalize: "off", spellcheck: "false", maxlength: 254, full: true })}
        ${Field.input({ label: "Contraseña", name: "password", type: "password", required: true, minlength: 8, maxlength: 72, autocomplete: "new-password", full: true, hint: "Al menos 8 caracteres." })}
        <p class="form-error field--full" role="alert" data-auth-error></p>
      </div>`,
      focus: 'input[name="email"]',
      onSubmit: (data, form) => {
        const button = $('button[type="submit"]', form.closest("dialog"));
        if (button.disabled) return false;
        button.disabled = true;
        Cloud.upgrade(data.email.trim().toLowerCase(), data.password)
          .then(() => {
            Modal.close("submit");
            App.render();
            Toast.show(`Listo: tu cuenta quedó guardada con ${Cloud.email}.`);
          })
          .catch(error => {
            button.disabled = false;
            $("[data-auth-error]", form).textContent = Cloud.authMessage(error);
          });
        return false;
      },
    });
  },
};
