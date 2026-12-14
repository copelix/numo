import { App } from "./app.js";
import { Router } from "./router.js";
import { UIState } from "./state.js";
import { Demo } from "../core/demo.js";
import { Finance } from "../core/finance.js";
import { PaymentMethods } from "../core/payment-methods.js";
import { IpcSync } from "../core/inflation.js";
import { Shared } from "../core/shared.js";
import { Store } from "../core/store.js";
import { Transfer } from "./transfer.js";
import { Forms } from "../forms/index.js";
import { Dates } from "../lib/dates.js";
import { Storage } from "../lib/storage.js";
import { $ } from "../lib/utils.js";
import { Backup } from "../sync/backup.js";
import { Cloud } from "../sync/cloud.js";
import { Move } from "../sync/move.js";
import { Sync } from "../sync/sync.js";
import { Calendar } from "../ui/calendar.js";
import { Modal } from "../ui/modal.js";
import { SharedUI } from "../ui/shared-ui.js";
import { Toast } from "../ui/toast.js";
import { Views } from "../views/index.js";

/** Acciones de los botones con data-action. Reciben (id, elemento). */
export const Actions = {
  "new-expense": () => Forms.expense(),
  "edit-expense": id => Forms.expense(id),
  "new-income": () => Forms.income(),
  "edit-income": id => Forms.income(id),
  "new-entry": () => Forms.entry(),
  "home-month": (_, el) => App.setHomeMonth(el.dataset.value === "today" ? "today" : Number(el.dataset.value)),
  "drill-category": (id, el) => {
    const cat = Finance.category(id);
    App.drill(
      { type: "gastos", categoryId: id, from: el.dataset.from, to: el.dataset.to },
      `Gastos de ${cat.name} del período.`,
    );
  },
  "drill-month": (_, el) => {
    const key = el.dataset.value,
      first = Dates.parse(`${key}-01`);
    App.drill(
      { from: `${key}-01`, to: `${key}-${Dates.pad(Dates.daysInMonth(first.getFullYear(), first.getMonth()))}` },
      `Movimientos de ${Dates.monthName(key)}.`,
    );
  },
  "new-subscription": () => Forms.subscription(),
  "edit-subscription": id => Forms.subscription(id),
  "new-goal": () => Forms.goal(),
  "edit-goal": id => Forms.goal(id),
  "contribute-goal": id => Forms.contribution(id),
  "new-category": () => Forms.category(),
  "edit-category": id => Forms.category(id),
  /** Baja un .ics: en el iPhone se abre Calendario con el cobro listo para agregar. */
  "calendar-ics": async (id, el) => {
    const kind = el.dataset.kind;
    const list = kind === "subscription" ? Store.state.subscriptions : Store.state.expenses;
    const item = list.find(x => x.id === id);
    if (!item) return;
    const ev = Calendar.event(item, kind);
    await Transfer.download(`${slug(ev.name)}.ics`, Calendar.ics([ev]), "text/calendar;charset=utf-8");
    Store.commit(state => {
      const target = (kind === "subscription" ? state.subscriptions : state.expenses).find(x => x.id === id);
      if (target) target.calendarKey = Calendar.key(target);
    });
    Toast.show("Tocá Agregar para agendar el cobro en tu calendario.");
  },
  /** Todos los cobros en un solo .ics, para agregarlos de una vez. */
  "calendar-ics-all": async () => {
    const st = Store.state;
    const items = [
      ...Finance.activeSubscriptions().map(item => ({ item, kind: "subscription" })),
      ...st.expenses.filter(e => e.recurring).map(item => ({ item, kind: "fixed" })),
    ];
    if (!items.length) return;
    const events = items.map(({ item, kind }) => Calendar.event(item, kind));
    await Transfer.download("numo-pagos.ics", Calendar.ics(events), "text/calendar;charset=utf-8");
    Store.commit(state => {
      for (const x of [...state.subscriptions, ...state.expenses])
        if (items.some(({ item }) => item.id === x.id)) x.calendarKey = Calendar.key(x);
    });
    Toast.show(`Tocá Agregar todo para agendar ${items.length} ${items.length === 1 ? "cobro" : "cobros"}.`);
  },
  "calendar-prev": () => {
    UIState.calendarOffset = Math.max(0, UIState.calendarOffset - 1);
    App.render();
  },
  "calendar-next": () => {
    UIState.calendarOffset = Math.min(12, UIState.calendarOffset + 1);
    App.render();
  },
  "calendar-today": () => {
    UIState.calendarOffset = 0;
    App.render();
  },
  segment: (_, el) => {
    const value = el.dataset.value;
    UIState[el.dataset.key] = /^\d+$/.test(value) ? Number(value) : value;
    App.render();
  },
  "filter-range": (_, el) => App.setFilterRange(el.dataset.value),
  "clear-filters": () => {
    UIState.filters = { q: "", categoryId: "", from: "", to: "" };
    UIState.expenseLimit = 60;
    App.render();
  },
  "show-more-expenses": () => {
    UIState.expenseLimit += 60;
    Views.renderExpenseResults();
  },
  "export-json": () => Transfer.exportJSON(),
  "export-csv": () => Transfer.exportCSV(),
  "export-sheet": () => Forms.exportSheet(),
  "remove-payment-method": method =>
    Store.commitWithUndo(`Quitaste “${method}” de la lista.`, state => PaymentMethods.forget(state, method)),
  "ipc-refresh": async (_id, el) => {
    el.disabled = true;
    el.textContent = "Buscando…";
    const updated = await IpcSync.refresh({ force: true });
    if (!updated) {
      App.render();
      Toast.show(
        navigator.onLine === false
          ? "Sin conexión. Probá de nuevo más tarde."
          : "Todavía no hay datos nuevos del INDEC.",
      );
    } else Toast.show("Listo: se actualizó la inflación.");
  },
  "export-backup": () => Forms.exportBackup(),
  import: () => $("#import-file").click(),
  "load-demo": () => {
    Store.commit(state => {
      Demo.add(state);
      Finance.settle();
    });
    Toast.show("Cargamos datos de ejemplo.");
  },
  "clear-demo": () => Store.commitWithUndo("Borraste los datos de ejemplo.", state => Demo.remove(state)),
  "reset-all": () => App.resetAll(),
  "sync-now": () => Sync.push(),
  "new-installment": () => Forms.installment(),
  "edit-installment": id => Forms.installment(id),
  "new-shared": () => Forms.shared(),
  "open-shared": id => {
    UIState.sharedId = id;
    if (Router.current() === "compartido") App.render({ resetScroll: true });
    else Router.go("compartido");
    // Un grupo tuyo ya compartido donde figurás como "Yo": que los demás vean tu nombre
    const ev = Shared.find(id);
    if (ev?.cloud?.role === "owner" && Shared.isPlaceholderName(Shared.name(ev, Shared.me(ev)))) Forms.myName();
  },
  "edit-my-name": () => Forms.editName(),
  "edit-shared": id => Forms.shared(id),
  "add-shared-item": id => Forms.sharedItem(id),
  "edit-shared-item": (id, el) => Forms.sharedItem(el.dataset.event, id),
  "share-shared": id => {
    const ev = Shared.find(id);
    if (ev) SharedUI.share(Shared.summary(ev));
  },
  "shared-mine": id => Forms.sharedMine(id),
  "settle-shared": id => Forms.settleShared(id),
  "share-group": id => Forms.shareGroup(id),
  "invite-group": id => Forms.sharedInvite(id),
  "leave-group": id => Forms.leaveGroup(id),
  "remove-shared-account": (id, el) => Forms.removeSharedAccount(el.dataset.event, id),
  "upgrade-account": () => Forms.upgradeAccount(),
  "shared-auto": id => Forms.sharedAuto(id),
  "edit-shared-member": (id, el) => Forms.sharedMember(el.dataset.event, id),
  "shared-pay": (id, el) =>
    Forms.sharedPayment(id, {
      from: el.dataset.from,
      to: el.dataset.to,
      amount: el.dataset.amount ? Number(el.dataset.amount) : undefined,
      currency: el.dataset.currency,
    }),
  "copy-text": async (text, el) => {
    try {
      await navigator.clipboard.writeText(text);
      Toast.show(`Copiado: ${text}`);
    } catch {
      // Sin portapapeles: se selecciona para copiar a mano
      const range = document.createRange();
      range.selectNodeContents(el.previousElementSibling ?? el);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
      Toast.show("Seleccionado: copialo a mano.");
    }
  },
  "shared-convert": id => Forms.sharedConvert(id),
  "remove-shared-payment": (id, el) => Forms.removeSharedPayment(el.dataset.event, id),
  "auth-signup": () => Forms.auth("signup"),
  "auth-login": () => Forms.auth("login"),
  "logo-news-ok": () => {
    Storage.write("numo:logoNews", Date.now());
    App.render();
  },
  "move-go": () => Move.go(),
  "move-open": () => location.assign(Move.NEW_ORIGIN),
  "auth-later": () => {
    Storage.write("numo:authNudge", Date.now());
    App.render();
  },
  "backup-later": () => {
    Backup.snooze();
    App.render();
  },
  "sign-out": async () => {
    const ok = await Modal.confirm({
      title: "Cerrar sesión",
      message: "Tus datos quedan guardados en tu cuenta. En este dispositivo se borran hasta que vuelvas a entrar.",
      confirmLabel: "Cerrar sesión",
    });
    if (!ok) return;
    await Sync.signOut();
    Router.go("inicio");
    Toast.show("Cerraste la sesión.");
  },
  "delete-account": async () => {
    const ok = await Modal.confirm({
      title: "Borrar tu cuenta",
      message:
        "Se borran tu cuenta y todos tus datos guardados en ella, para siempre. Los grupos compartidos que armaste pasan a otra persona del grupo. Si querés, antes bajá una copia en Más → Tus datos.",
      confirmLabel: "Borrar para siempre",
      danger: true,
    });
    if (!ok) return;
    try {
      await Sync.pause(); // que no se suba nada a una cuenta que se está borrando
      await Cloud.deleteAccount();
      await Sync.signOut({ push: false });
      Router.go("inicio");
      Toast.show("Borramos tu cuenta y tus datos.");
    } catch (error) {
      Sync.resume();
      Toast.show(
        error?.code === "unavailable"
          ? "Sin conexión: probá de nuevo cuando tengas internet."
          : "No se pudo borrar la cuenta. Probá de nuevo en un rato.",
      );
    }
  },
};

/** Nombre de archivo sin acentos ni símbolos: "Disney+" → "disney". */
function slug(text) {
  return (
    String(text)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "pago"
  );
}
