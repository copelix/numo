import { html } from "../lib/html.js";
import { $ } from "../lib/utils.js";
import { Modal } from "./modal.js";
import { Toast } from "./toast.js";

/* Partes de pantalla de los gastos compartidos (la lógica está en core/shared.js). */
export const SharedUI = {
  /** Los datos para pagarle a alguien, con un botón para copiar cada uno. */
  payDetails(member) {
    const labels = { mp: "Mercado Pago", venmo: "Venmo", zelle: "Zelle" };
    const entries = Object.entries(member?.pay ?? {});
    if (!entries.length) return "";
    return html`<ul class="pay-details">${entries.map(
      ([k, v]) => html`<li><span class="small muted">${labels[k]}</span><span class="pay-details__value">${v}</span>
        <button type="button" class="btn btn--compact" data-action="copy-text" data-id="${v}" aria-label="Copiar ${labels[k]} de ${member.name}">Copiar</button></li>`,
    )}</ul>`;
  },

  /** Compartir el resumen: menú del celular si se puede; si no, copiar; si no, mostrarlo para copiar a mano. */
  async share(text) {
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ text });
        return;
      }
    } catch (error) {
      if (error?.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(text);
      Toast.show("Copiamos el resumen: pegalo en el grupo de WhatsApp.");
      return;
    } catch {
      /* sin portapapeles: se muestra para copiar a mano */
    }
    Modal.open({
      title: "Resumen para compartir",
      description: "Copialo y pegalo en el grupo.",
      body: html`<textarea class="input" rows="12" readonly id="share-text" style="width:100%;font-family:var(--mono);font-size:13px">${text}</textarea>`,
      actions: [{ value: "cancel", label: "Listo", variant: "primary" }],
      onReady: form => {
        const t = $("#share-text", form);
        t.focus();
        t.select();
      },
    });
  },
};
