import { configureStoreSearch, defineMiddlewares } from '@medusajs/framework/http'
import { agentGateway } from '../lib/agent-gateway'
import { oauthHandler } from '../lib/oauth-handler'

// The product index declares filterable `status` and `sales_channel_ids`, so
// the route narrows it to published products in the key's sales channels.
export default defineMiddlewares({
  routes: [
    // Agent gateway: resolves the principal and rate limits. Matchers also run
    // on the plugin's routes (verified in T1.0).
    ...['/ucp', '/acp', '/agent', '/.well-known', '/poppy'].map((matcher) => ({
      matcher,
      middlewares: [agentGateway],
    })),
    // Better Auth (OAuth authorization server). Deliberately not behind the
    // agent gateway: sign-in and token traffic must not be rate limited as anonymous.
    {
      matcher: '/oauth',
      bodyParser: false,
      middlewares: [oauthHandler],
    },
    {
      method: ['POST'],
      matcher: '/store/search',
      middlewares: [
        configureStoreSearch({
          allowed_indexes: {
            product: true,
          },
        }),
      ],
    },
  ],
})
