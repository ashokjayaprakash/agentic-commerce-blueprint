import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { PUBLIC_ORIGIN } from "../../../lib/better-auth"
import { storyline } from "../../../lib/storyline"

const operation = { $ref: "#/components/schemas/Operation" }
const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: { type: "object", properties: { error: { type: "string" } } } } },
})

// OpenAPI 3.1 for the Poppy API. The proposeOrder 202 requires `operation`
// (same shape as PDA's mock proposalResponses) so PDA sends the write without
// its own approval card (R7).
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "max-age=300")
  res.json({
    openapi: "3.1.0",
    info: {
      title: `${storyline.brand.storeName} Poppy API`,
      version: "1.0.0",
      description:
        "Search the catalog, propose orders and returns. An order or a return is proposed as an operation that the user approves, then the agent confirms it at the operations endpoint.",
    },
    servers: [{ url: `${PUBLIC_ORIGIN}/poppy/api` }],
    components: {
      securitySchemes: {
        session: { type: "http", scheme: "DPoP", description: "Personal Agent Protocol Session Token" },
      },
      schemas: {
        Operation: {
          type: "object",
          required: ["operation_id", "revision", "state", "summary", "confirmation", "result"],
          properties: {
            operation_id: { type: "string" },
            revision: { type: "integer" },
            state: { enum: ["proposed", "in_progress", "succeeded", "failed", "cancelled", "expired"] },
            summary: { type: "string" },
            terms: { type: "object" },
          },
        },
      },
    },
    paths: {
      "/products": {
        get: {
          operationId: "searchProducts",
          summary: "Search products by text. Works signed out. Prices are in the store currency.",
          security: [{ session: [] }],
          parameters: [
            { name: "q", in: "query", required: false, schema: { type: "string" }, description: "Search text, e.g. shirt" },
          ],
          responses: {
            "200": {
              description: "Matching products",
              content: { "application/json": { schema: { type: "object", properties: { products: { type: "array", items: { type: "object" } } } } } },
            },
          },
        },
      },
      "/orders": {
        post: {
          operationId: "proposeOrder",
          summary: "Propose an order for the user to approve. Requires a signed-in Session.",
          description: "Signed-in users don't need to provide contact or address details.",
          security: [{ session: ["checkout.complete"] }],
          parameters: [
            { name: "Idempotency-Key", in: "header", required: true, schema: { type: "string" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["items"],
                  properties: {
                    shipping_address: {
                      type: "object",
                      description: "Where to ship. Omit for signed-in users: the store uses their default shipping address.",
                      required: ["first_name", "last_name", "street_address", "address_locality", "postal_code", "address_country"],
                      properties: {
                        first_name: { type: "string" },
                        last_name: { type: "string" },
                        street_address: { type: "string", example: "Nyhavn 1" },
                        address_locality: { type: "string", example: "Copenhagen" },
                        postal_code: { type: "string", example: "1051" },
                        address_country: { type: "string", description: "ISO 3166-1 alpha-2", example: "DK" },
                      },
                    },
                    items: {
                      type: "array",
                      minItems: 1,
                      items: {
                        type: "object",
                        required: ["variant_id", "quantity"],
                        properties: { variant_id: { type: "string", description: "Variant id from searchProducts" }, quantity: { type: "integer", minimum: 1 } },
                      },
                    },
                  },
                },
              },
            },
          },
          responses: {
            "202": {
              description: "Operation proposed; confirm it at the operations endpoint",
              content: {
                "application/json": {
                  schema: { type: "object", required: ["operation"], properties: { operation } },
                },
              },
            },
            "403": errorResponse("sign_in_required or insufficient_scope"),
          },
        },
      },
      "/returns": {
        post: {
          operationId: "proposeReturn",
          summary: "Propose returning an item from one of the user's orders, for the user to approve. Requires a signed-in Session.",
          description:
            "Name the item in plain words (e.g. \"sweatshirt\"). Omit order to use the latest order holding that item. The store checks the return window and quotes the refund.",
          security: [{ session: ["checkout.complete"] }],
          parameters: [
            { name: "Idempotency-Key", in: "header", required: true, schema: { type: "string" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["item"],
                  properties: {
                    item: { type: "string", description: "The product to return, e.g. Crew Sweatshirt", example: "sweatshirt" },
                    order: { type: "string", description: "Order number, e.g. 47. Optional.", example: "47" },
                    quantity: { type: "integer", minimum: 1, description: "Defaults to 1" },
                    reason: { type: "string", description: "Why, in the user's words, e.g. too small. Optional." },
                  },
                },
              },
            },
          },
          responses: {
            "202": {
              description: "Return proposed; confirm it at the operations endpoint",
              content: {
                "application/json": {
                  schema: { type: "object", required: ["operation"], properties: { operation } },
                },
              },
            },
            "422": errorResponse("return_refused or item_unclear (error_description says why)"),
          },
        },
      },
      "/orders/{order_id}": {
        get: {
          operationId: "getOrder",
          summary: "Read an order placed through this API.",
          security: [{ session: ["checkout.complete"] }],
          parameters: [{ name: "order_id", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            "200": { description: "The order", content: { "application/json": { schema: { type: "object" } } } },
            "404": errorResponse("order_not_found"),
          },
        },
      },
    },
  })
}
