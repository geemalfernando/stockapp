// src/components/LoadingBays.js
import React from 'react';
import { Link } from 'react-router-dom';
import { Truck, Warehouse } from 'lucide-react';
import { locationName, money, plural } from '../utils/format';

const BOXES_WHEN_FULL = 40;
const STEPS = [1, 2, 2.5, 5];

// One drawn box stands for a round number of cases, picked so the fullest place still fits.
const casesPerBox = (mostCases) => {
  for (let size = 1; ; size *= 10) {
    const step = STEPS.find((value) => Number.isInteger(value * size) && mostCases / (value * size) <= BOXES_WHEN_FULL);
    if (step) return step * size;
  }
};

export const isLorry = (location) => /^lorry/i.test(location);

// Every store and lorry side by side, with boxes stacked up to show how much each one holds.
const LoadingBays = ({ stock, locations, lowUnder }) => {
  const bays = locations.map((location) => {
    const records = stock.filter((record) => record.location === location);
    return {
      location,
      cases: records.reduce((sum, record) => sum + Math.floor(record.quantity / record.piecesPerCase), 0),
      value: records.reduce((sum, record) => sum + record.price * record.quantity, 0),
      items: records.filter((record) => record.quantity > 0).length,
      low: records.filter((record) => record.quantity > 0 && record.quantity < lowUnder).length,
    };
  });
  const perBox = casesPerBox(Math.max(...bays.map((bay) => bay.cases), 1));

  return (
    <section className="mb-6 rounded-md border border-slate-300/80 bg-white" aria-label="Stock in each store and lorry">
      <div className="grid grid-cols-2 lg:grid-cols-4">
        {bays.map((bay) => {
          const Icon = isLorry(bay.location) ? Truck : Warehouse;
          const boxes = Math.ceil(bay.cases / perBox);
          return (
            <Link key={bay.location} to={`/stock?location=${bay.location}`} className="group flex flex-col border-slate-200 px-3 pt-4 hover:bg-slate-50 sm:px-5 [&:nth-child(even)]:border-l [&:nth-child(n+3)]:border-t lg:[&:nth-child(n+2)]:border-l lg:[&:nth-child(n+3)]:border-t-0">
              <span className="flex items-center gap-2 font-head text-lg font-semibold text-slate-900"><Icon className="h-5 w-5 text-slate-500" aria-hidden="true" /> {locationName(bay.location)}</span>
              <span className="tabular text-sm text-slate-600">{plural(bay.cases, 'case')}, {plural(bay.items, 'item')}</span>
              <span className="mt-3 flex min-h-[4.25rem] flex-1 flex-wrap-reverse content-start gap-[3px]" aria-hidden="true">
                {Array.from({ length: boxes }, (_, index) => (
                  <span key={index} className="relative h-3.5 w-[calc((100%-27px)/10)] rounded-[1px] bg-carton-500"><span className="absolute inset-x-0 top-1/2 h-px bg-carton-300" /></span>
                ))}
                {boxes === 0 && <span className="text-sm text-slate-500">Empty</span>}
              </span>
              <span className="mt-1 block h-1.5 bg-signal-400" aria-hidden="true" />
              <span className="flex flex-wrap justify-between gap-x-3 py-2.5 text-sm">
                <span className="tabular font-medium text-slate-900">{money(bay.value)}</span>
                {bay.low > 0 && <span className="font-medium text-amber-800">{bay.low} low</span>}
              </span>
            </Link>
          );
        })}
      </div>
      <p className="border-t border-slate-200 px-5 py-2 text-xs text-slate-500">Each box is {plural(perBox, 'case')}. Values use the selling price.</p>
    </section>
  );
};

export default LoadingBays;
