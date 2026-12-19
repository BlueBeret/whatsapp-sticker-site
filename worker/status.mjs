export const ttl = 45000;
export const unknown = {
  online: null, soundMode: 'off', stickersTotal: null, usersTotal: null, updated: null,
};

export function valid(sample, now) {
  if (!sample || Object.keys(sample).length !== 5 || typeof sample.updated !== 'string') return false;
  const updated = Date.parse(sample.updated);
  const count = n => n === null || (Number.isSafeInteger(n) && n >= 0);
  return updated <= now && now - updated < ttl &&
    new Date(updated).toISOString() === sample.updated &&
    [true, false, null].includes(sample.online) &&
    ['native', 'off'].includes(sample.soundMode) &&
    count(sample.stickersTotal) && count(sample.usersTotal);
}
