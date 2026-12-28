/* Data contract for the Nossa Casa iPad board. No network or storage here. */
"use strict";
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const SHIFTS = Object.freeze({day:"day", night:"night", shift1:"day", shift2:"day", shift3:"night", off:"off", forcedOff:"forcedOff", unknown:"unknown"});
function monthOffset(month, offset) {
  if (!MONTH.test(month)) throw new TypeError("invalid month");
  const [year, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(year, m - 1 + offset, 1));
  return d.toISOString().slice(0, 7);
}
function datesInMonth(month) {
  const [year, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return Array.from({length:last}, (_,i) => month + "-" + String(i+1).padStart(2,"0"));
}
/**
 * The caller MUST supply only the authenticated user's own plan-visible factory
 * sources, not household-wide state. The existing Nekuma engine owns all math.
 * Never include source names, member names, IDs, notes, transactions or banks.
 */
function createSnapshot({sourceId, month, includeCalendar = false, factorySources, factoryScheduleDay, dashboardSalaryCards}) {
  if (!MONTH.test(month) || typeof sourceId !== "string" || !sourceId) throw new TypeError("invalid selection");
  const source = factorySources().find(item => item.id === sourceId);
  if (!source) throw new Error("source not available to authenticated member");
  const months = Array.from({length:13}, (_,i)=>monthOffset(month,i-1));
  const calendar = includeCalendar ? months.flatMap(m=>datesInMonth(m).map(date=>{
    const result = factoryScheduleDay(source,date);
    return {date, shift:Object.hasOwn(SHIFTS,result?.type) ? SHIFTS[result.type] : "unknown"};
  })) : [];
  const salaries = months.map(paymentMonth => {
    const card = dashboardSalaryCards(paymentMonth).find(item => item.kind === "factory" && item.id === source.id);
    const available = card && !card.needsConfig && card.deductions?.configured === true
      && typeof card.netAmount === "number" && Number.isFinite(card.netAmount) && card.netAmount >= 0
      && ["JPY","BRL","USD","EUR"].includes(card.currency);
    return {paymentMonth, net:available ? card.netAmount : null, currency:available ? card.currency : null,
      status:available ? "estimated" : "unconfigured"};
  });
  return {version:1, calendar, salaries};
}
if (typeof module !== "undefined" && module.exports) module.exports = {createSnapshot, monthOffset};
