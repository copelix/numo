/* =========================================================================
   BARRA DE ABAJO (celular): la pestaña activa se estira y muestra su nombre,
   y una píldora celeste se desliza hasta ella. También se puede deslizar el dedo
   por la barra: la píldora lo sigue de pestaña en pestaña y al soltar cambia de pantalla.
   ========================================================================= */
export const Tabbar = {
  /**
   * Dónde va la píldora cuando termina la animación. Las pestañas se reparten el ancho:
   * cada una vale 1 y la activa vale `grow`, con `gap` de separación entre ellas.
   * Se calcula así (y no midiendo) porque al tocar, las pestañas todavía están cambiando de ancho.
   */
  pill({ inner, padLeft, gap, count, index, grow }) {
    const unit = (inner - gap * (count - 1)) / (count - 1 + grow);
    return { left: padLeft + index * (unit + gap), width: unit * grow };
  },

  /**
   * Cuánto se estira la activa: lo elegido (`min`), salvo que su nombre no entre; ahí, lo justo
   * para que entre (`need` px). Con letras más anchas, "Compartidos" en un celular chico no entra con 2,2.
   */
  grow({ inner, gap, count, need, min }) {
    const free = inner - gap * (count - 1);
    if (need >= free) return min;
    return Math.max(min, (need * (count - 1)) / (free - need));
  },

  /** Lo que ocupa la pestaña con su nombre a la vista: ícono, separación, nombre y un margen a los lados. */
  need(link) {
    const label = link.querySelector("span");
    const icon = link.querySelector("svg");
    const css = getComputedStyle(link);
    const side = Number.parseFloat(css.getPropertyValue("--tab-side")) || 0;
    const space = Number.parseFloat(css.getPropertyValue("--tab-space")) || 0;
    return (icon?.getBoundingClientRect().width ?? 0) + space + (label?.scrollWidth ?? 0) + side * 2;
  },

  /** Lleva la píldora a la pestaña activa. Sin `animate`, aparece directo en su lugar. */
  place(nav, { animate = true } = {}) {
    const pill = nav?.querySelector(".nav__pill");
    if (!pill) return;
    const links = [...nav.querySelectorAll(".nav__link")];
    const index = links.findIndex(a => a.getAttribute("aria-current") === "page");
    pill.hidden = index < 0 || !nav.clientWidth;
    if (pill.hidden) return;
    const css = getComputedStyle(nav);
    const padLeft = Number.parseFloat(css.paddingLeft) || 0;
    const inner = nav.clientWidth - padLeft - (Number.parseFloat(css.paddingRight) || 0);
    const gap = Number.parseFloat(css.columnGap) || 0;
    const grow = this.grow({
      inner,
      gap,
      count: links.length,
      need: this.need(links[index]),
      min: Number.parseFloat(css.getPropertyValue("--tab-grow")) || 1,
    });
    nav.style.setProperty("--tab-grow-now", grow.toFixed(3));
    const { left, width } = this.pill({ inner, padLeft, gap, count: links.length, index, grow });
    if (!animate) pill.style.transition = "none";
    pill.style.transform = `translateX(${left.toFixed(1)}px)`;
    pill.style.width = `${width.toFixed(1)}px`;
    if (!animate) {
      void pill.offsetWidth;
      pill.style.transition = "";
    }
  },
  /** La pestaña que está bajo el dedo: la más cercana a `x` entre los bordes [izquierda, derecha] de cada una. */
  indexAt(x, edges) {
    let best = 0,
      dist = Number.POSITIVE_INFINITY;
    edges.forEach(([left, right], i) => {
      const d = x < left ? left - x : x > right ? x - right : 0;
      if (d < dist) {
        dist = d;
        best = i;
      }
    });
    return best;
  },

  /** Deslizar el dedo por la barra para elegir pestaña. Se conecta una sola vez. */
  bindDrag(nav) {
    if (!nav || nav.dataset.drag) return;
    nav.dataset.drag = "1";
    const START = 8; // px que hay que mover el dedo para que cuente como deslizar y no como toque
    let drag = null;
    const links = () => [...nav.querySelectorAll(".nav__link")];
    const current = () => links().findIndex(a => a.getAttribute("aria-current") === "page");
    const mark = index => {
      const all = links();
      for (const [i, a] of all.entries()) {
        if (i === index) a.setAttribute("aria-current", "page");
        else a.removeAttribute("aria-current");
      }
      this.place(nav);
    };
    const end = go => {
      if (!drag) return;
      const { moved, index, from } = drag;
      drag = null;
      nav.classList.remove("is-dragging");
      if (!moved) return;
      // Después de deslizar, el navegador igual manda un "click": que no cuente
      nav.dataset.justDragged = "1";
      setTimeout(() => delete nav.dataset.justDragged, 400);
      if (go && index !== from) location.hash = links()[index].getAttribute("href");
      else mark(from);
    };
    nav.addEventListener("pointerdown", event => {
      if (event.button > 0 || !event.target.closest(".nav__link")) return;
      drag = { x: event.clientX, moved: false, from: current(), index: current(), id: event.pointerId };
    });
    nav.addEventListener("pointermove", event => {
      if (!drag || event.pointerId !== drag.id) return;
      if (!drag.moved) {
        if (Math.abs(event.clientX - drag.x) < START) return;
        drag.moved = true;
        nav.classList.add("is-dragging");
        try {
          nav.setPointerCapture(event.pointerId);
        } catch {
          // Sin captura igual anda mientras el dedo siga sobre la barra
        }
      }
      const edges = links().map(a => {
        const r = a.getBoundingClientRect();
        return [r.left, r.right];
      });
      const index = this.indexAt(event.clientX, edges);
      if (index === drag.index) return;
      drag.index = index;
      mark(index);
      navigator.vibrate?.(8);
    });
    nav.addEventListener("pointerup", () => end(true));
    nav.addEventListener("pointercancel", () => end(false));
    nav.addEventListener(
      "click",
      event => {
        if (nav.dataset.justDragged) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      true,
    );
  },
};
