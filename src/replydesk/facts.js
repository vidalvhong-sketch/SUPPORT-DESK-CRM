const dayIndex = (d) => Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86400000);
const daysBetween = (iso, now) => (iso ? dayIndex(now) - dayIndex(new Date(iso)) : null);

export function orderFacts(results, storeId, now) {
  const ok = (results || []).filter((r) => r.ok);
  const failed = (results || []).filter((r) => !r.ok).map((r) => r.storeName);
  const own = (results || []).find((r) => r.storeId === storeId);
  if (own && !own.ok) return { found: false, lookupFailed: failed };
  const newest = (list) => list.flatMap((r) => r.orders.map((o) => ({ ...o, storeName: r.storeName })))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  const o = newest(ok.filter((r) => r.storeId === storeId)) || newest(ok);
  if (!o) return failed.length ? { found: false, lookupFailed: failed } : { found: false };
  return {
    found: true, storeName: o.storeName, orderName: o.name, orderedAt: o.createdAt, deliveredAt: o.deliveredAt || null,
    daysSinceDelivery: daysBetween(o.deliveredAt, now), daysSinceOrder: daysBetween(o.createdAt, now),
    total: o.total?.amount ?? null, currency: o.total?.currency ?? null,
    financialStatus: o.financialStatus, fulfillmentStatus: o.fulfillmentStatus, refunded: (o.refunds || []).length > 0,
  };
}

export function factsBlock(f) {
  if (!f.found && f.lookupFailed?.length) return `Shopify lookup failed for: ${f.lookupFailed.join(', ')}. Do not state any order details; ask the customer for their order number if it matters.`;
  if (!f.found) return 'No Shopify order found for this customer.';
  return [
    `Store: ${f.storeName}`, `Order: ${f.orderName}`, `Ordered: ${f.orderedAt} (${f.daysSinceOrder} days ago)`,
    `Delivered: ${f.deliveredAt || 'not delivered yet'}`, `Days since delivery: ${f.daysSinceDelivery ?? 'n/a'}`,
    `Total: ${f.total} ${f.currency}`, `Payment status: ${f.financialStatus}`, `Fulfillment status: ${f.fulfillmentStatus}`,
    `Already refunded: ${f.refunded ? 'yes' : 'no'}`,
  ].join('\n');
}
