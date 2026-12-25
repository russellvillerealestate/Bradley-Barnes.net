// All numeric defaults are editable examples. Rates in the forms are percentage points.
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2, minimumFractionDigits: 2, trailingZeroDisplay: 'stripIfInteger' });
const money = n => usd.format(Math.abs(n) < 0.005 ? 0 : n);
const fixed = n => (Math.abs(n) < 0.005 ? 0 : n).toFixed(2);
const pct = fraction => fixed(100 * fraction) + '%';
const field = (key, label, unit, value, min, max, step, hint) => ({key, label, unit, value, min, max, step, hint});
const dollars = (key, label, example, hint, min = 0) => field(key, label, '$', example, min, 1e10, .01, hint);
const percent = (key, label, example, hint, min = 0) => field(key, label, '%', example, min, 100, .001, hint);
const loan = [
  percent('rate', 'Annual interest rate', 6.5, 'Enter a fixed annual rate from a loan quote.'),
  field('term', 'Loan term', 'years', 30, 1, 50, 1)
];
const price = dollars('price', 'Purchase price', 175000, undefined, .01);
const vacancy = percent('vacancy', 'Expected vacancy', 5, 'Share of potential rent you expect to lose.');
const target = percent('target', 'Target capitalization rate', 8, 'Annual net operating income as a share of the purchase price.', .001);
const rent = dollars('rent', 'Monthly rent', 1650, 'Use full rent before vacancy.');
const expenses = dollars('expenses', 'Annual operating costs', 6300, 'Include tax, insurance, management, maintenance and owner-paid utilities. Leave out loan payments and major repairs.');
const reserve = dollars('reserve', 'Monthly repair reserve', 100, 'Extra savings for major replacements.');
const saleFields = [
  dollars('sale', 'Expected sale price', 220000, undefined, .01),
  dollars('payoff', 'Total loan payoff', 135000, 'Use a payoff estimate covering all secured loans at closing.'),
  dollars('fees', 'Selling and closing costs', 0, 'Enter your agreed fees, transfer costs and prorations. The example assumes none.'),
  dollars('concessions', 'Repairs and buyer credits', 0, 'Include any other cash due from you at closing.')
];
function paymentFactor(rate, years) {
  const monthly = rate / 1200;
  return monthly === 0 ? 1 / (years * 12) : monthly / -Math.expm1(-years * 12 * Math.log1p(monthly));
}
function sellerCash(v) { return v.sale - v.payoff - v.fees - v.concessions; }
function targetValue(income, rate) { return income > 0 ? money(income * 100 / rate) : 'No positive price'; }
function breakEven(cost, fullIncome) {
  return fullIncome > 0 ? pct(cost / fullIncome) : 'No rent entered';
}
function tool(title, intro, fields, run) {
  return { title, intro, fields, calculate(values) {
    for (const f of fields) {
      const n = values?.[f.key];
      if (!Number.isFinite(n) || n < f.min || n > f.max ||
          Math.abs(Math.round(n / f.step) * f.step - n) > Math.max(1e-9, Number.EPSILON * Math.abs(n) * 4)) {
        throw new RangeError(`Check “${f.label}”. Enter a number from ${f.min} to ${f.max} in increments of ${f.step}.`);
      }
    }
    return run(values);
  }};
}
const rental = tool('Rental property returns',
  'Estimate monthly cash flow, five-year income and the price that meets your target return.',
  [price, rent, vacancy, expenses, reserve, percent('down', 'Down payment', 20, 'Enter 100 for a cash purchase.'),
    ...loan, dollars('upfront', 'Other cash at purchase', 3500, 'Include closing costs and immediate repairs.'), target],
  v => {
    const full = v.rent * 12;
    const income = full * (1 - v.vacancy / 100) - v.expenses;
    const down = v.price * (v.down / 100);
    const payment = (v.price - down) * paymentFactor(v.rate, v.term);
    const cash = down + v.upfront;
    const annual = income - 12 * (payment + v.reserve);
    return {
      metrics: [
        ['Monthly cash flow', money(annual / 12)],
        ['Annual net operating income', money(income)],
        ['Capitalization rate', pct(income / v.price)],
        ['Price at target rate', targetValue(income, v.target)],
        ['Monthly principal and interest', money(payment)],
        ['Cash invested at purchase', money(cash)],
        ['Annual cash-on-cash return', cash > 0 ? pct(annual / cash) : 'No cash invested'],
        ['Break-even occupancy', breakEven(v.expenses + 12 * (payment + v.reserve), full)],
        ['Five-year cash flow', money(5 * (income - 12 * v.reserve) - 12 * Math.min(5, v.term) * payment)]
      ], notes: [
        'Operating income excludes debt and reserves. Cash flow deducts both. Occupancy above 100% means full rent would still fall short.',
        'The five-year estimate holds rent and costs flat, excludes initial investment, resale and income taxes, and stops payments at loan maturity.'
      ]
    };
  });
const commercial = tool('Commercial property analysis',
  'Compare income, loan coverage and price per square foot on a commercial property.',
  [{ ...price, value: 650000 }, field('area', 'Rentable area', 'square feet', 10000, 1, 1e9, 1),
    dollars('gross', 'Annual rent at full occupancy', 84000), vacancy,
    dollars('other', 'Other annual income', 0, 'Use expected collections, including reimbursements, after vacancy.'),
    { ...expenses, value: 21000 }, dollars('debt', 'Annual loan payments', 36000, 'Principal and interest only.'), target],
  v => {
    const income = v.gross * (1 - v.vacancy / 100) + v.other - v.expenses;
    return {
      metrics: [
        ['Annual net operating income', money(income)],
        ['Capitalization rate', pct(income / v.price)],
        ['Price at target rate', targetValue(income, v.target)],
        ['Annual cash after debt', money(income - v.debt)],
        ['Debt service coverage', v.debt > 0 ? fixed(income / v.debt) + '×' : 'No debt payments'],
        ['Price per square foot', money(v.price / v.area)],
        ['Annual rent per square foot', money(v.gross / v.area)],
        ['Break-even occupancy', breakEven(Math.max(0, v.expenses + v.debt - v.other), v.gross)]
      ], notes: [
        'Coverage divides operating income by annual loan payments. Below 1×, income falls short. Occupancy above 100% also indicates a shortfall.',
        'This one-year scenario excludes major improvements, leasing costs, reserves, sale proceeds and income taxes. The target price assumes unchanged operating income.'
      ]
    };
  });
const hold = tool('Sell or rent it out?',
  'See the cash a sale could release and the income you could keep by renting for a year.',
  [...saleFields, rent, vacancy, expenses, reserve, dollars('debt', 'Monthly principal and interest', 800, 'Exclude escrow payments for taxes and insurance already included above.')],
  v => {
    const proceeds = sellerCash(v);
    const flow = v.rent * (1 - v.vacancy / 100) - v.expenses / 12 - v.reserve - v.debt;
    return {
      metrics: [
        ['Monthly rental cash flow', money(flow)],
        ['Cash from selling now', money(proceeds)],
        ['First-year rental cash flow', money(flow * 12)],
        ['Annual cash flow ÷ sale proceeds', proceeds > 0 ? pct(flow * 12 / proceeds) : 'No positive proceeds'],
        ['Monthly rent to break even', v.vacancy < 100 ? money((v.expenses / 12 + v.reserve + v.debt) / (1 - v.vacancy / 100)) : 'No occupied months']
      ], notes: [
        'Selling releases cash once. Renting keeps the property. The percentage compares annual cash flow to the cash a sale would release.',
        'This comparison assumes constant monthly payments and excludes future price changes, loan paydown as an equity gain, reinvestment returns and income taxes. Include all negotiated selling costs.'
      ]
    };
  });
const seller = tool('Seller proceeds',
  'Estimate how much cash a sale would leave after paying off loans and closing costs.',
  saleFields, v => {
    const total = v.payoff + v.fees + v.concessions;
    const cash = sellerCash(v);
    return {
      metrics: [
        [cash < 0 ? 'Cash needed at closing' : 'Estimated cash to seller', money(Math.abs(cash))],
        ['Sale price less loan payoff', money(v.sale - v.payoff)],
        ['Costs and credits', money(v.fees + v.concessions)],
        ['Break-even sale price', money(total)]
      ], notes: [
        'The estimate treats your fees and credits as fixed dollar amounts and excludes income taxes. Enter any negotiated fees. Confirm the final figures with your closing agent.'
      ]
    };
  });
const tax = tool('Property tax estimate',
  'Use the taxable assessment and total millage from your local tax records.',
  [dollars('assessed', 'Taxable assessed value', 40000, 'Use the taxable amount on the assessment record, which can differ from market value.'),
    field('mills', 'Total millage', 'mills', 45, 0, 1000, .0001, 'One mill is $1 per $1,000 of assessed value.'),
    dollars('credit', 'Confirmed annual tax credits', 0, 'Include only credits that apply to this bill.')],
  v => {
    const gross = v.assessed * v.mills / 1000;
    const annual = Math.max(0, gross - v.credit);
    return {
      metrics: [
        ['Estimated annual tax', money(annual)],
        ['Monthly amount to set aside', money(annual / 12)],
        ['Tax before credits', money(gross)],
        ['Credits applied', money(Math.min(gross, v.credit))]
      ], notes: [
        'The assessment and millage are examples. Confirm current amounts with your county. The estimate caps credits at the calculated tax and excludes special assessments, fees and penalties.'
      ]
    };
  });
const afford = tool('Home buying budget',
  'Start with a monthly payment that fits your budget and estimate a home price.',
  [dollars('budget', 'Monthly housing budget', 1700, 'Include loan payments, tax, insurance and dues.'),
    dollars('down', 'Cash for down payment', 35000, 'Set aside separate cash for closing costs and repairs.'),
    ...loan, dollars('tax', 'Annual property taxes', 1800), dollars('insurance', 'Annual home insurance', 1800),
    dollars('other', 'Other monthly costs', 0, 'Include mortgage insurance, association dues and any extra monthly reserve.')],
  v => {
    const costs = (v.tax + v.insurance) / 12 + v.other;
    const available = v.budget - costs;
    const loanAmount = Math.max(0, available) / paymentFactor(v.rate, v.term);
    return {
      metrics: [
        ['Estimated purchase budget', available < 0 ? 'Over budget' : money(v.down + loanAmount)],
        ['Estimated loan amount', money(loanAmount)],
        ['Monthly principal and interest', money(Math.max(0, available))],
        ['Other monthly costs combined', money(costs)],
        ...(available < 0 ? [['Monthly shortfall before loan', money(-available)]] : [])
      ], notes: [
        'This estimate assumes a fully amortizing fixed-rate loan and the costs you entered. Adjust taxes, insurance and dues for each home.',
        'Lenders evaluate income, other debt and credit separately. This estimate does not establish loan eligibility.'
      ]
    };
  });
export const calculators = { rental, commercial, hold, seller, tax, afford };
