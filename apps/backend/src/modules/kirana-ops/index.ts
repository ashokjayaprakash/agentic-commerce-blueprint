import { Module } from "@medusajs/framework/utils"
import KiranaOpsModuleService from "./service"

export const KIRANA_OPS_MODULE = "kiranaOps"

export default Module(KIRANA_OPS_MODULE, {
  service: KiranaOpsModuleService,
})
