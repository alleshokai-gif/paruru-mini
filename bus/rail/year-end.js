// Weekday dates on which the railways used by the home routes run their weekend timetable.
// Odakyu https://www.odakyu.jp/support/sqhj7l0000000ag9-att/daiya261130.pdf
// Tokyu  https://www.tokyu.co.jp/company/information/detail/62766.html
// JR East and Tokyo Metro announce the same 12/30-1/3 period. Jan 2 and 3 already fall on a weekend.
export const YEAR_END_OVERRIDES = Object.freeze({
  '2026-12-30': 'weekend', '2026-12-31': 'weekend', '2027-01-01': 'weekend'
});
