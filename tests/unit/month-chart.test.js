import { describe, expect, it } from "vitest";
import { MonthChart } from "../../src/ui/month-chart.js";

describe("gráfico del mes: lo agendado", () => {
  it("arranca en lo gastado hoy y suma cada pago en su día hasta fin de mes", () => {
    const pending = [0, 0, 0, 500, 0, 0, 200];
    expect(MonthChart.planned(1000, pending, 3)).toEqual([1000, 1500, 1500, 1500, 1700]);
  });

  it("cuenta lo que vence hoy", () => {
    expect(MonthChart.planned(1000, [0, 300, 0], 2)).toEqual([1300, 1300]);
  });

  it("no dibuja nada si no queda nada agendado", () => {
    expect(MonthChart.planned(1000, [400, 0, 0, 0], 2)).toEqual([]);
  });
});
