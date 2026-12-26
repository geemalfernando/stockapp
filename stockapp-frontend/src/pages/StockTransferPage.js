import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeftRight, Boxes, Search } from 'lucide-react';
import { fetchInventoryItems, fetchLocations, transferMany } from '../api/inventory';
import { isLorry } from '../components/LoadingBays';
import { Alert, Button, Card, EmptyState, Field, Input, PageHeader, PageLoading, Select, Table, Td, Th, useToast } from '../components/ui';
import { apiError, locationName, plural, stockText } from '../utils/format';

const countText = (record) => (record ? stockText(Math.floor(record.quantity / record.piecesPerCase), record.quantity % record.piecesPerCase) : '-');

const StockTransferPage = () => {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [stock, setStock] = useState(null);
  const [locations, setLocations] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [amounts, setAmounts] = useState({}); // { itemId: { cases, pieces } }

  const load = useCallback(async () => {
    try {
      const [items, places] = await Promise.all([fetchInventoryItems(), fetchLocations()]);
      setStock(items);
      setLocations(places);
    } catch (err) {
      setError(apiError(err, 'Could not load stock.'));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Usually stock goes from the first store to the first lorry.
  const valid = (location) => (locations.includes(location) ? location : null);
  const from = valid(params.get('from')) || locations.find((l) => !isLorry(l) && l !== params.get('to')) || '';
  const to = valid(params.get('to')) || locations.find((l) => isLorry(l) && l !== from) || locations.find((l) => l !== from) || '';
  const setRoute = (nextFrom, nextTo) => { setAmounts({}); setError(''); setParams({ from: nextFrom, to: nextTo }, { replace: true }); };

  const here = useMemo(() => (stock || []).filter((record) => record.location === from && record.quantity > 0).sort((a, b) => a.name.localeCompare(b.name)), [stock, from]);
  const there = useMemo(() => new Map((stock || []).filter((record) => record.location === to).map((record) => [record.name, record])), [stock, to]);

  if (!stock) return <><PageHeader title="Load a lorry" />{error ? <Alert>{error}</Alert> : <PageLoading />}</>;

  const quantityOf = (record) => (Number(amounts[record._id]?.cases) || 0) * record.piecesPerCase + (Number(amounts[record._id]?.pieces) || 0);
  const lines = here.map((record) => ({ record, quantity: quantityOf(record) })).filter((line) => line.quantity > 0);
  const tooMany = lines.filter(({ record, quantity }) => quantity > record.quantity);
  const pieces = lines.reduce((sum, line) => sum + line.quantity, 0);
  const cases = lines.reduce((sum, { record, quantity }) => sum + Math.floor(quantity / record.piecesPerCase), 0);
  const shown = here.filter((record) => record.name.toLowerCase().includes(search.trim().toLowerCase()));

  const setAmount = (record, field, value) => setAmounts({ ...amounts, [record._id]: { ...amounts[record._id], [field]: value === '' ? '' : Math.max(0, parseInt(value, 10) || 0) } });
  const fillAll = () => setAmounts(Object.fromEntries(here.map((record) => [record._id, { cases: Math.floor(record.quantity / record.piecesPerCase), pieces: record.quantity % record.piecesPerCase }])));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await transferMany({ fromLocation: from, toLocation: to, lines: lines.map(({ record, quantity }) => ({ itemId: record._id, quantity })) });
      toast(`Moved ${plural(lines.length, 'item')} from ${locationName(from)} to ${locationName(to)}.`);
      setAmounts({});
      setSearch('');
      await load();
    } catch (err) {
      setError(apiError(err, 'Could not move this stock. Nothing was moved.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit}>
      <PageHeader title="Load a lorry" subtitle="Move many items at once, out to a lorry in the morning or back to the store in the evening." />
      <Card className="mb-6">
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_1fr]">
          <Field label="From">
            <Select value={from} onChange={(e) => setRoute(e.target.value, e.target.value === to ? from : to)}>
              {locations.map((location) => <option key={location} value={location}>{locationName(location)}</option>)}
            </Select>
          </Field>
          <Button variant="secondary" aria-label="Swap from and to" onClick={() => setRoute(to, from)}><ArrowLeftRight className="h-4 w-4" aria-hidden="true" /> <span className="sm:hidden">Swap</span></Button>
          <Field label="To">
            <Select value={to} onChange={(e) => setRoute(e.target.value === from ? to : from, e.target.value)}>
              {locations.map((location) => <option key={location} value={location}>{locationName(location)}</option>)}
            </Select>
          </Field>
        </div>
      </Card>

      {here.length === 0 ? (
        <Card flush><EmptyState icon={Boxes} title={`${locationName(from)} is empty`}>Choose another place to move stock from.</EmptyState></Card>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:max-w-xs">
              <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" aria-hidden="true" />
              <Input className="pl-9" placeholder="Search item" aria-label="Search item" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
            </div>
            <span className="flex gap-2">
              <Button variant="secondary" onClick={fillAll}>Fill in everything</Button>
              <Button variant="ghost" disabled={lines.length === 0} onClick={() => setAmounts({})}>Clear</Button>
            </span>
          </div>
          <Card flush>
            {shown.length === 0 ? <EmptyState title="No items match" /> : (
              <Table>
                <thead><tr><Th>Item</Th><Th className="hidden sm:table-cell">At {locationName(from)}</Th><Th className="hidden sm:table-cell">At {locationName(to)}</Th><Th>Cases</Th><Th>Pieces</Th></tr></thead>
                <tbody>
                  {shown.map((record) => {
                    const quantity = quantityOf(record);
                    const over = quantity > record.quantity;
                    return (
                      <tr key={record._id} className={quantity > 0 ? 'bg-brand-50' : ''}>
                        <Td className="sm:min-w-[200px]"><span className="font-medium">{record.name}</span><div className="text-xs text-slate-500">{record.piecesPerCase} per case<span className="tabular block sm:hidden">{countText(record)} here</span></div></Td>
                        <Td className="tabular hidden whitespace-nowrap sm:table-cell">{countText(record)}</Td>
                        <Td className="tabular hidden whitespace-nowrap text-slate-600 sm:table-cell">{countText(there.get(record.name))}</Td>
                        <Td className="!px-2 sm:!px-4"><Input className="!h-10 !w-16 sm:!w-20" type="number" min="0" placeholder="0" aria-label={`Cases of ${record.name}`} value={amounts[record._id]?.cases ?? ''} onChange={(e) => setAmount(record, 'cases', e.target.value)} />{over && <div className="mt-1 text-xs text-red-700">Only {countText(record)} here</div>}</Td>
                        <Td className="!px-2 sm:!px-4"><Input className="!h-10 !w-16 sm:!w-20" type="number" min="0" placeholder="0" aria-label={`Pieces of ${record.name}`} value={amounts[record._id]?.pieces ?? ''} onChange={(e) => setAmount(record, 'pieces', e.target.value)} /></Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
          </Card>
          <div className="sticky bottom-0 z-10 -mx-4 mt-4 border-t-4 border-signal-400 bg-white px-4 py-3 shadow-[0_-4px_12px_rgba(10,31,56,0.08)] sm:mx-0 sm:px-5">
            {error && <Alert className="mb-3">{error}</Alert>}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="tabular text-sm text-slate-700">{lines.length === 0 ? 'Type how much to move next to each item.' : `${plural(lines.length, 'item')}, ${plural(cases, 'full case')}, ${plural(pieces, 'piece')} in total`}</p>
              <Button type="submit" size="lg" busy={saving} disabled={lines.length === 0 || tooMany.length > 0}>Move to {locationName(to)}</Button>
            </div>
          </div>
        </>
      )}
    </form>
  );
};

export default StockTransferPage;
