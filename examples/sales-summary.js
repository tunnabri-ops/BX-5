// Run: node bin/bx5.js run examples/sales-summary.js --input @examples/sales.json
const byRegion = tools.groupBy(input.sales, "region");
print("regions:", Object.keys(byRegion).join(", "));
state.runs = (state.runs ?? 0) + 1;
output = Object.fromEntries(
  Object.entries(byRegion).map(([region, items]) => [
    region,
    {
      orders: items.length,
      total: tools.round(tools.sum(items.map((i) => i.amount))),
      average: tools.round(tools.mean(items.map((i) => i.amount))),
    },
  ]),
);
