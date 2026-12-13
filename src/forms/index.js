import { MovementsForms } from "./movements.js";
import { SubscriptionForms } from "./subscription.js";
import { InstallmentForms } from "./installment.js";
import { SharedForms } from "./shared.js";
import { AuthForms } from "./auth.js";
import { PlanningForms } from "./planning.js";
import { SheetImportForms } from "./sheet-import.js";
import { ExportForms } from "./export.js";
import { JoinForms } from "./join.js";

/* =========================================================================
   12. FORMULARIOS
   ========================================================================= */
export const Forms = {
  ...MovementsForms,
  ...SubscriptionForms,
  ...InstallmentForms,
  ...SharedForms,
  ...AuthForms,
  ...PlanningForms,
  ...SheetImportForms,
  ...ExportForms,
  ...JoinForms,
};
