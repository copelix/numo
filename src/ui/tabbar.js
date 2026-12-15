/* =========================================================================
   BARRA DE ABAJO (celular): la pestaña activa se estira y muestra su nombre,
   y una píldora celeste se desliza hasta ella.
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
};
