export const dateRanges = [
  ['3', '近3月'], ['6', '近6月'], ['12', '近1年'], ['ytd', '今年以来'],
];

export const dateRangeOptions = dateRanges.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');

export function dateRangeStart(end, preset) {
  if (preset === 'ytd') return end.slice(0, 4) + '-01-01';
  const date = new Date(end + 'T00:00:00Z');
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - Number(preset));
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString().slice(0, 10);
}

export const shanghaiToday = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai'}).format(new Date());
