import { MedusaService } from "@medusajs/framework/utils"
import LostSale from "./models/lost-sale"

class KiranaOpsModuleService extends MedusaService({
  LostSale,
}) {}

export default KiranaOpsModuleService
