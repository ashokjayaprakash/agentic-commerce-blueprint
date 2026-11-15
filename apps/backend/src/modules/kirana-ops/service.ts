import { MedusaService } from "@medusajs/framework/utils"
import LostSale from "./models/lost-sale"
import PurchaseOrder from "./models/purchase-order"
import Quote from "./models/quote"
import RestockRun from "./models/restock-run"

class KiranaOpsModuleService extends MedusaService({
  LostSale,
  RestockRun,
  Quote,
  PurchaseOrder,
}) {}

export default KiranaOpsModuleService
