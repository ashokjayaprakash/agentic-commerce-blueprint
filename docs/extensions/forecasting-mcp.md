# Demand forecasting (MCP tools)

Purpose: give the store or procurement agent stock and demand forecasts (what to reorder, when).

Template extension point: the MCP tool registry in `apps/mcp`; a forecasting tool is registered like any other tool.

Storyline implements: the forecast logic or provider call, using its own order history and seasonality (festivals,
monsoon, pack sizes) and the tool config in its fixtures.

Open questions:
- Heuristic (moving average) or a model/service? Where does it run?
- Input data: order history only, or also stock levels and supplier lead times?
- Read-only tool returning a forecast, or also a tool that proposes purchase orders (needs a policy cap)?
- Refresh cadence and how results are cached.
