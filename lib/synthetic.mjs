export function syntheticPayments(now = Date.now()) {
  const references = ['Studio subscription', 'Design services', 'Workshop access', 'Digital storefront', 'Brand consultancy', 'Annual membership', 'Creative assets', 'Monthly invoice'];
  return Array.from({ length: 70 }, (_, index) => {
    const risk = index % 9 === 0 ? 60 : index % 5 === 0 ? 35 : 5;
    const status = risk >= 60 ? 'declined' : index % 11 === 0 ? 'refunded' : 'approved';
    const amount = risk >= 60 ? 250000 + index * 1100 : risk >= 30 ? 50000 + (index * 7193) % 41000 : 2400 + (index * 7193) % 47100;
    return {
      id: 'e0000000-0000-4000-8000-' + String(index).padStart(12, '0'),
      amount,
      currency: 'USD',
      reference: references[index % references.length],
      merchant: index % 4 === 0 ? 'Juniper Market' : 'Northstar Studio',
      status,
      risk,
      reasons: risk >= 60 ? ['High amount'] : risk >= 30 ? ['Elevated amount'] : [],
      created_at: new Date(now - index * 9800000).toISOString()
    };
  });
}

export function syntheticOverview() {
  const payments = syntheticPayments();
  const stats = { total: payments.length, approved: 0, declined: 0, refunded: 0, volume: '0' };
  const daily = new Map();
  let volume = 0;
  for (const payment of payments) {
    stats[payment.status]++;
    if (payment.status !== 'approved') continue;
    const day = payment.created_at.slice(0, 10);
    daily.set(day, (daily.get(day) ?? 0) + payment.amount);
    volume += payment.amount;
  }
  stats.volume = String(volume);
  return { payments, stats, merchants: [], series: Array.from(daily, ([day, volume]) => ({ day, volume: String(volume) })) };
}
