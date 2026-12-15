import { describe, expect, it } from "vitest";
import { MonthChart } from "../../src/ui/month-chart.js";

describe("gráfico del mes: proyección", () => {
  it("arranca en lo gastado hoy y suma cada pago agendado en su día", () => {
    const pending = [0, 0, 0, 500, 0, 0, 200];
    expect(MonthChart.projection(1000, pending, 3)).toEqual([1000, 1500, 1500, 1500, 1700]);
  });

  it("suma lo que se suele gastar por día desde mañana", () => {
    expect(MonthChart.projection(1000, [0, 0, 0, 500], 2, 100)).toEqual([1000, 1100, 1700]);
  });

  it("cuenta lo que vence hoy", () => {
    expect(MonthChart.projection(1000, [0, 300, 0], 2)).toEqual([1300, 1300]);
  });

  it("no dibuja nada sin pagos agendados ni meses anteriores", () => {
    expect(MonthChart.projection(1000, [400, 0, 0, 0], 2)).toEqual([]);
  });
});
