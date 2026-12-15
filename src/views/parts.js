import { CONFIG } from "../config.js";
import { Finance } from "../core/finance.js";
import { Money } from "../core/money.js";
import { Store } from "../core/store.js";
import { Dates } from "../lib/dates.js";
import { html } from "../lib/html.js";
import { Storage } from "../lib/storage.js";
import { Backup } from "../sync/backup.js";
import { Cloud } from "../sync/cloud.js";
import { Move } from "../sync/move.js";
import { Sync } from "../sync/sync.js";
import { icon } from "../ui/icons.js";

export const PartsViews = {
  /* ---------- Piezas compartidas ---------- */
  reminderBanner() {
    const days = Store.state.settings.remindDays;
    const due = Finance.upcoming().filter(p => p.days <= days);
    if (!due.length) return "";
    return html`<div class="banner" role="status">${icon("bell")}<div>
      <strong>${due.length === 1 ? "Tenés un pago cerca" : `Tenés ${due.length} pagos cerca`}</strong>
      <p class="small">${due.map(p => `${p.name} ${Dates.relative(p.days)} (${Money.format(p.amount, p.currency)})`).join(" · ")}</p>
    </div></div>`;
  },

  /**
   * Aviso de una sola vez: Numo estrena logo. Lo ve quien ya usaba la app (no quien llega con los ejemplos),
   * hasta que toca "Entendido" o hasta fin de febrero de 2027.
   */
  logoNews() {
    if (!Storage.available || Storage.read("numo:logoNews") || !Store.hasUserData()) return "";
    if (Dates.today() > "2027-02-28") return "";
    const ua = navigator.userAgent;
    const device = {
      ios: /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1),
      android: /Android/i.test(ua),
      installed: matchMedia("(display-mode: standalone)").matches || navigator.standalone === true,
    };
    const tip = this.logoNewsTip(device, Sync.mode !== "local");
    return html`<div class="banner banner--info banner--news" role="status">
      <svg class="banner__app-icon" viewBox="0 0 256 256" aria-hidden="true" focusable="false"><rect width="256" height="256" rx="56"/><path transform="translate(128 128) scale(.66) translate(-128 -128)" d="M48.75 220V92A47.75 47.75 0 0 1 144.25 92V164A15.25 15.25 0 0 0 174.75 164V36H207.25V164A47.75 47.75 0 0 1 111.75 164V92A15.25 15.25 0 0 0 81.25 92V220Z"/></svg>
      <div>
        <strong>Numo estrena logo</strong>
        <p class="small muted">La n que se da vuelta en una u: lo que entra y lo que sale de tu plata. En la tarjeta del saldo, el logo se llena con lo que te queda del mes.</p>
        ${tip && html`<p class="small" style="margin-top:6px">${tip}</p>`}
      </div>
      <div class="btn-row banner__actions"><button type="button" class="btn btn--compact btn--primary" data-action="logo-news-ok">Entendido</button></div>
    </div>`;
  },
  /** Qué hacer con el ícono de la pantalla de inicio, según el celular. Vacío si no hay nada que hacer. */
  logoNewsTip({ ios, android, installed }, hasAccount) {
    if (!installed) return "";
    if (ios)
      return hasAccount
        ? "Para ver el ícono nuevo en tu pantalla de inicio, borrá el acceso a Numo y volvé a agregarlo desde Safari (Compartir → Agregar a inicio). Tus datos siguen en tu cuenta."
        : "El ícono de tu pantalla de inicio sigue con el dibujo anterior. Antes de cambiarlo, creá tu cuenta en Más → Tu cuenta: si borrás el acceso sin cuenta, se borran los datos de este celular.";
    if (android) return "El ícono de tu pantalla de inicio se cambia solo en el transcurso del día.";
    return "";
  },
  /** En la dirección vieja: avisa que Numo se mudó y lleva los datos a la nueva. */
  moveBanner() {
    if (!Move.isOldHome()) return "";
    const withAccount = Sync.mode === "cloud" && Cloud.signedIn && !Cloud.isAnonymous;
    const carry = !withAccount && Store.hasUserData();
    return html`<div class="banner banner--info" role="status">${icon("sparkle")}<div>
      <strong>Numo se mudó a numo.net.ar</strong>
      <p class="small muted">${
        withAccount
          ? "Entrá ahí con tu mail y tu contraseña: tus datos te esperan."
          : carry
            ? "Tocá el botón y te llevamos con todos tus datos. Acá no se borra nada."
            : "Es la misma app, con dirección propia."
      }</p>
    </div><div class="btn-row banner__actions">
      <button type="button" class="btn btn--compact btn--primary" data-action="${carry ? "move-go" : "move-open"}">${carry ? "Llevar mis datos" : "Ir a numo.net.ar"}</button>
    </div></div>`;
  },

  /** Invita a crear la cuenta (web) o recuerda hacer una copia (solo navegador). */
  saveBanner() {
    if (Move.isOldHome()) return "";
    if (Sync.mode !== "local" || !Storage.available) return "";
    if (Cloud.enabled) {
      if (Storage.read("numo:authNudge") && Date.now() - Number(Storage.read("numo:authNudge")) < 5 * 86400000)
        return "";
      return html`<div class="banner banner--info">${icon("cloud")}<div>
        <strong>Que no se te pierda nada</strong>
        <p class="small muted">Creá tu cuenta gratis: tus datos quedan guardados y los ves en el celular y en la compu.</p>
      </div><div class="btn-row banner__actions">
        <button type="button" class="btn btn--compact" data-action="auth-later">Después</button>
        <button type="button" class="btn btn--compact btn--primary" data-action="auth-signup">Crear cuenta</button>
      </div></div>`;
    }
    if (!Backup.due()) return "";
    return html`<div class="banner banner--info">${icon("save")}<div>
      <strong>Hacé una copia de tus datos</strong>
      <p class="small muted">Están guardados solo en este navegador. Con una copia, si cambiás de teléfono no perdés nada.</p>
    </div><div class="btn-row banner__actions">
      <button type="button" class="btn btn--compact" data-action="backup-later">Después</button>
      <button type="button" class="btn btn--compact btn--primary" data-action="export-json">Bajar copia</button>
    </div></div>`;
  },

  demoBanner() {
    if (!Store.hasDemoData()) return "";
    return html`<div class="banner banner--info">${icon("sparkle")}<div>
      <strong>Estos son datos de ejemplo</strong>
      <p class="small muted">Sirven para ver cómo funciona todo. Cuando quieras empezar con lo tuyo, borralos.</p>
    </div><button type="button" class="btn btn--compact" data-action="clear-demo">Borrar ejemplos</button></div>`;
  },

  /**
   * "Próximo pago": qué se paga y cuánto, y una tira con los próximos 7 días donde el día del pago
   * va marcado con el celeste de la marca (los otros días con pagos llevan un punto).
   */
  hero() {
    const upcoming = Finance.upcoming();
    const next = upcoming[0];
    if (!next) {
      return html`<section class="card next-pay" aria-label="Próximo pago">
        <header class="next-pay__head"><span class="next-pay__label">Próximo pago</span></header>
        <div class="next-pay__main">
          <div class="next-pay__body">
            <p class="next-pay__name">Nada pendiente</p>
            <p class="small muted">Agregá tus suscripciones para ver acá qué se viene.</p>
          </div>
          <button type="button" class="btn btn--primary btn--compact" data-action="new-subscription">Agregar</button>
        </div>
      </section>`;
    }
    const today = Dates.today();
    const week = Array.from({ length: 7 }, (_, i) => Dates.addDays(today, i));
    const busy = new Set(upcoming.map(p => p.date));
    const weekday = iso => Dates.parse(iso).toLocaleDateString("es-AR", { weekday: "short" }).replace(".", "");
    const sameDay = upcoming.filter(p => p.date === next.date).length - 1;
    const details = [Dates.formatShort(next.date), next.paymentMethod, sameDay > 0 ? `+${sameDay} ese día` : ""]
      .filter(Boolean)
      .join(" · ");
    return html`<section class="card next-pay" aria-label="Próximo pago: ${next.name}, ${Dates.relative(next.days)}">
      <header class="next-pay__head">
        <span class="next-pay__label">Próximo pago</span>
        <span class="badge${next.days < CONFIG.soonDays ? " badge--soon" : ""}">${Dates.relative(next.days)}</span>
      </header>
      <div class="next-pay__main">
        <div class="next-pay__body">
          <p class="next-pay__name">${next.name}</p>
          <p class="small muted">${details}</p>
        </div>
        <div class="next-pay__end">
          <span class="next-pay__amount num">${Money.format(next.amount, next.currency)}</span>
          ${next.currency !== Money.base && html`<span class="small muted num">${Money.format(Money.cost(next))}</span>`}
        </div>
      </div>
      <ol class="next-pay__week" aria-hidden="true">${week.map(
        iso =>
          html`<li class="next-pay__day${iso === next.date ? " is-due" : ""}${iso === today ? " is-today" : ""}${iso !== next.date && busy.has(iso) ? " is-busy" : ""}">
            <span class="next-pay__wd">${weekday(iso)}</span><span class="next-pay__n">${Number(iso.slice(8))}</span>
          </li>`,
      )}</ol>
    </section>`;
  },

  /** Al final de cada pantalla, solo la marca. */
  footer() {
    return html`<footer class="brand-foot" aria-hidden="true"><svg class="brand-foot__logo" viewBox="40 28 465 200" focusable="false"><path class="brand__symbol" d="M48 220V92A48.5 48.5 0 0 1 145 92V164A14.5 14.5 0 0 0 174 164V36H208V164A48.5 48.5 0 0 1 111 164V92A14.5 14.5 0 0 0 82 92V220Z"/><path class="brand__word" transform="translate(141.5 220) scale(0.92)" d="M94.05 -100V-34A36 36 0 0 0 166.05 -34V-100H145.05V-34A15 15 0 0 1 115.05 -34V-100ZM188.1 0V-71.04A30.96 30.96 0 0 1 250.02 -71.04V0H229.02V-71.04A9.96 9.96 0 0 0 209.1 -71.04V0ZM229.02 0V-71.04A30.96 30.96 0 0 1 290.94 -71.04V0H269.94V-71.04A9.96 9.96 0 0 0 250.02 -71.04V0ZM310.26 -66A36 36 0 0 1 382.26 -66V-34A36 36 0 0 1 310.26 -34ZM331.26 -66V-34A15 15 0 0 0 361.26 -34V-66A15 15 0 0 0 331.26 -66Z"/></svg></footer>`;
  },

  accountCard() {
    if (Sync.mode === "cloud" && Sync.provider === "numo") {
      return html`<section class="card" id="cuenta">
        <header class="card__head"><h2 class="card__title">Tu cuenta de Numo</h2>${icon("cloud")}</header>
        ${
          Cloud.isAnonymous
            ? html`<p>Entraste <strong>sin cuenta</strong>, con un link para sumarte a un grupo. Tus datos se guardan, pero solo podés entrar desde este dispositivo.</p>
        <div class="btn-row section"><button type="button" class="btn btn--primary" data-action="upgrade-account">Guardar con un mail</button></div>`
            : html`<p>Entraste como <strong>${Cloud.email}</strong>. Tus datos se guardan en tu cuenta y se sincronizan entre todos los dispositivos donde entres.</p>`
        }
        <p class="small muted" style="margin-top:8px">Solo vos los ves. También quedan en este dispositivo, así la app abre sin internet.</p>
        ${
          !Cloud.isAnonymous &&
          html`<p class="account-name section"><span><span class="small muted">Tu nombre en los grupos compartidos</span><strong data-my-name>${Cloud.name || "Sin cargar"}</strong></span>
          <button type="button" class="btn btn--compact" data-action="edit-my-name">${Cloud.name ? "Cambiar" : "Cargar"}</button></p>`
        }
        <p class="small" style="margin-top:12px" data-sync-status>${Sync.statusLabel()}</p>
        <div class="btn-row section">
          <button type="button" class="btn" data-action="sync-now">Guardar ahora</button>
          <button type="button" class="btn" data-action="sign-out">Cerrar sesión</button>
        </div>
        <p class="small section"><button type="button" class="link-btn" data-action="delete-account">Borrar mi cuenta y mis datos</button></p>
      </section>`;
    }
    if (Sync.mode === "cloud") {
      return html`<section class="card" id="cuenta">
        <header class="card__head"><h2 class="card__title">Guardado en la nube</h2>${icon("cloud")}</header>
        <p>Tus datos se guardan en privado en tu cuenta de Claude y se sincronizan entre el celular y la compu.</p>
        <p class="small muted" style="margin-top:8px">Nadie más los ve. Si compartís el link, cada persona arranca con su propia app vacía.</p>
        <p class="small" style="margin-top:12px" data-sync-status>${Sync.statusLabel()}</p>
        <div class="btn-row section"><button type="button" class="btn" data-action="sync-now">Guardar ahora</button></div>
      </section>`;
    }
    if (Sync.mode === "connecting") {
      return html`<section class="card" id="cuenta">
        <header class="card__head"><h2 class="card__title">Guardado</h2></header>
        <p class="small muted" data-sync-status>${Sync.statusLabel()}</p>
      </section>`;
    }
    return html`<section class="card" id="cuenta">
      <header class="card__head"><h2 class="card__title">Guardado en este navegador</h2><span class="badge badge--soon">Sin sincronizar</span></header>
      <p>Tus datos se guardan solo en este navegador. Nadie más los ve, pero si borrás los datos del navegador o cambiás de teléfono, se pierden.</p>
      ${
        Cloud.enabled &&
        html`<p class="section"><strong>Creá tu cuenta gratis</strong> y tus datos quedan guardados: no se pierden y los ves en el celular y en la compu.</p>
      <div class="btn-row section">
        <button type="button" class="btn btn--primary" data-action="auth-signup">Crear cuenta</button>
        <button type="button" class="btn" data-action="auth-login">Ya tengo cuenta</button>
      </div>`
      }
      <p class="small muted" style="margin-top:8px">Cada tanto hacé una copia en Más → Tus datos para tener un respaldo.</p>
    </section>`;
  },
};
