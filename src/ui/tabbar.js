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
    const { left, width } = this.pill({
      inner: nav.clientWidth - padLeft - (Number.parseFloat(css.paddingRight) || 0),
      padLeft,
      gap: Number.parseFloat(css.columnGap) || 0,
      count: links.length,
      index,
      grow: Number.parseFloat(css.getPropertyValue("--tab-grow")) || 1,
    });
    if (!animate) pill.style.transition = "none";
    pill.style.transform = `translateX(${left.toFixed(1)}px)`;
    pill.style.width = `${width.toFixed(1)}px`;
    if (!animate) {
      void pill.offsetWidth;
      pill.style.transition = "";
    }
  },
};
