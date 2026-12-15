import { describe, expect, it } from "vitest";
import { Tabbar } from "../../src/ui/tabbar.js";

describe("barra de abajo: dónde va la píldora", () => {
  const bar = { inner: 362, padLeft: 6, gap: 4, count: 5, grow: 2.2 };

  it("la activa mide `grow` veces lo que una pestaña común", () => {
    const { width } = Tabbar.pill({ ...bar, index: 0 });
    const unit = (362 - 16) / (4 + 2.2);
    expect(width).toBeCloseTo(unit * 2.2);
  });

  it("arranca después de las pestañas de la izquierda y sus separaciones", () => {
    const unit = (362 - 16) / (4 + 2.2);
    expect(Tabbar.pill({ ...bar, index: 0 }).left).toBeCloseTo(6);
    expect(Tabbar.pill({ ...bar, index: 2 }).left).toBeCloseTo(6 + 2 * (unit + 4));
  });

  it("en la última pestaña termina justo en el borde", () => {
    const { left, width } = Tabbar.pill({ ...bar, index: 4 });
    expect(left + width).toBeCloseTo(6 + 362);
  });
});

describe("barra de abajo: cuánto se estira la activa", () => {
  const bar = { inner: 316, gap: 4, count: 5, min: 2.2 };

  it("si el nombre entra, se estira lo elegido", () => {
    expect(Tabbar.grow({ ...bar, need: 100 })).toBe(2.2);
  });

  it("si no entra, se estira lo justo para que entre", () => {
    const grow = Tabbar.grow({ ...bar, need: 130 });
    const unit = (316 - 16) / (4 + grow);
    expect(grow).toBeGreaterThan(2.2);
    expect(unit * grow).toBeCloseTo(130);
  });

  it("si no puede entrar de ninguna forma, se queda con lo elegido", () => {
    expect(Tabbar.grow({ ...bar, need: 400 })).toBe(2.2);
  });
});

describe("barra de abajo: qué pestaña está bajo el dedo", () => {
  const edges = [
    [10, 60],
    [64, 184],
    [188, 238],
    [242, 292],
    [296, 346],
  ];

  it("la que tiene el dedo encima", () => {
    expect(Tabbar.indexAt(100, edges)).toBe(1);
    expect(Tabbar.indexAt(300, edges)).toBe(4);
  });

  it("en la separación entre dos, la más cercana", () => {
    expect(Tabbar.indexAt(61, edges)).toBe(0);
    expect(Tabbar.indexAt(63, edges)).toBe(1);
  });

  it("fuera de la barra, la de la punta", () => {
    expect(Tabbar.indexAt(-20, edges)).toBe(0);
    expect(Tabbar.indexAt(500, edges)).toBe(4);
  });
});
