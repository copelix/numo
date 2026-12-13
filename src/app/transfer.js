import { App } from "./app.js";
import { collect, fileName, workbookSheets } from "../core/export.js";
import { Store } from "../core/store.js";
import { FileData } from "../core/transfer.js";
import { Forms } from "../forms/index.js";
import { Dates } from "../lib/dates.js";
import { readXlsx } from "../lib/xlsx.js";
import { writeXlsx } from "../lib/xlsx-write.js";
import { Backup } from "../sync/backup.js";
import { Sync } from "../sync/sync.js";
import { Modal } from "../ui/modal.js";
import { Toast } from "../ui/toast.js";

/* =========================================================================
   Importar y exportar desde la pantalla: descargar, elegir archivo, preguntar
   y avisar. Armar y leer los archivos está en core/transfer.js.
   ========================================================================= */
export const Transfer = {
  /** Ofrece el archivo para guardar. Devuelve true si se descargó (o se entregó para guardar). */
  async download(filename, content, type) {
    if (Sync.downloads) {
      try {
        await Sync.downloads.save({ filename, data: content });
        return true;
      } catch (error) {
        if (error?.code !== "declined")
          Toast.show("No se pudo exportar desde esta vista. Probá abriendo la app en claude.ai.");
        return false;
      }
    }
    // Fuera de Claude: descarga común del navegador
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = Object.assign(document.createElement("a"), { href: url, download: filename });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  },

  /** Copia de seguridad: todo el estado, para restaurarlo con Importar. */
  async exportJSON() {
    const ok = await this.download(
      `numo-copia-${Dates.today()}.json`,
      JSON.stringify(Store.state, null, 2),
      "application/json",
    );
    // Solo cuenta como copia si se bajó; así "Tus datos" y el aviso de copia quedan al día
    if (ok) {
      Backup.mark();
      App.render();
    }
    return ok;
  },

  /** Planilla de Excel con las hojas que correspondan a lo elegido (ver core/export.js). */
  exportXlsx(data = collect()) {
    const bytes = writeXlsx(workbookSheets(data));
    return this.download(
      fileName(data, "xlsx"),
      bytes,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
  },

  /** El CSV que Numo vuelve a importar directo. */
  exportCSV(data = collect()) {
    return this.download(fileName(data, "csv"), FileData.csv(data), "text/csv;charset=utf-8");
  },

  /**
   * Importa un archivo: la copia JSON de Numo, el CSV que exporta Numo, o una planilla propia
   * (Excel .xlsx o CSV con cualquier formato), que abre el asistente para elegir las columnas.
   */
  async importFile(file) {
    const name = file.name.toLowerCase();
    try {
      if (name.endsWith(".xls"))
        return Toast.show("Ese es el formato viejo de Excel. Abrilo en Excel, guardalo como .xlsx y probá de nuevo.");
      if (name.endsWith(".xlsx")) return Forms.importSheet(file.name, await readXlsx(await file.arrayBuffer()));
      const text = (await file.text()).replace(/^\ufeff/, "");
      if (name.endsWith(".json")) return await this.importJSON(text);
      const rows = FileData.parseCSV(text);
      if (FileData.isNumoCSV(rows)) return this.importCSV(text);
      Forms.importSheet(file.name, [{ name: file.name, rows }]);
    } catch (error) {
      console.error(error);
      Toast.show("No se pudo leer el archivo. Probá con un Excel (.xlsx), un CSV o una copia JSON de Numo.");
    }
  },

  async importJSON(text) {
    const data = FileData.readBackup(text);
    const ok = await Modal.confirm({
      title: "Importar copia completa",
      message:
        "Esto reemplaza todos los datos actuales por los del archivo. Si no estás seguro, exportá primero una copia.",
      confirmLabel: "Reemplazar",
      danger: true,
    });
    if (!ok) return;
    Store.replace(data, { touch: true });
    App.settle();
    Toast.show("Datos importados.");
  },

  importCSV(text) {
    const { added, skipped } = FileData.importCSV(text);
    Toast.show(`Se importaron ${added} filas${skipped ? ` (${skipped} con datos incompletos se omitieron)` : ""}.`);
  },
};
