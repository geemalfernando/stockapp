import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Download, FileSpreadsheet, FileUp } from 'lucide-react';
import { fetchImports, previewImport, runImport } from '../api/imports';
import { fetchLocations } from '../api/inventory';
import { Alert, Badge, Button, buttonClass, Card, EmptyState, Field, inputClass, PageHeader, PageLoading, Segments, Select, Stat, StatStrip, Table, Td, Th, useToast } from '../components/ui';
import { datedName, decodeText, downloadCsv, parseCsv } from '../utils/csv';
import { buildRows, findHeaderRow, guessColumns, IMPORT_TYPES, missingFields, templateTable } from '../utils/importTypes';
import { apiError, formatDateTime, locationName, money, plural } from '../utils/format';

const MAX_BYTES = 8 * 1024 * 1024;
const ROWS_SHOWN = 100;
const STATUS = { new: ['good', 'New'], update: ['info', 'Update'], same: ['neutral', 'No change'], skip: ['neutral', 'Skipped'], error: ['danger', 'Problem'] };
const DEFAULT_OPTIONS = { stockMode: 'set', takeStock: true, createCustomers: true, dateOrder: 'dmy', location: '' };

// A file with the same headings as last time gets the same matching as last time.
const mappingKey = (type, headers) => `import-columns:${type}:${headers.join('|')}`;
const loadMapping = (type, headers) => {
  try {
    return JSON.parse(localStorage.getItem(mappingKey(type, headers))) || guessColumns(type, headers);
  } catch {
    return guessColumns(type, headers);
  }
};
const saveMapping = (type, headers, mapping) => {
  try { localStorage.setItem(mappingKey(type, headers), JSON.stringify(mapping)); } catch { /* it just will not be remembered */ }
};

const Choice = ({ name, checked, onChange, title, detail }) => (
  <label className={`flex cursor-pointer items-start gap-3 rounded-md border px-4 py-3 ${checked ? 'border-brand-600 bg-brand-50' : 'border-slate-300 bg-white hover:bg-slate-50'}`}>
    <input type="radio" name={name} checked={checked} onChange={onChange} className="mt-1 accent-brand-600" />
    <span><span className="block text-sm font-medium text-slate-900">{title}</span><span className="block text-xs text-slate-600">{detail}</span></span>
  </label>
);

const Tick = ({ checked, onChange, children }) => (
  <label className="flex items-start gap-2 text-sm text-slate-800"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 accent-brand-600" /> <span>{children}</span></label>
);

const FileDrop = ({ onFile, onText, busy }) => {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const [pasted, setPasted] = useState('');
  const drop = (e) => {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]);
  };
  return (
    <>
      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={`rounded-md border-2 border-dashed px-6 py-10 text-center ${over ? 'border-brand-600 bg-brand-50' : 'border-slate-300'}`}
      >
        <FileSpreadsheet className="mx-auto mb-3 h-9 w-9 text-slate-400" aria-hidden="true" />
        <p className="mb-3 text-sm text-slate-700">Drop a CSV file here</p>
        <input ref={input} type="file" accept=".csv,.tsv,.txt,text/csv" className="hidden" aria-label="CSV file" onChange={(e) => { if (e.target.files[0]) onFile(e.target.files[0]); e.target.value = ''; }} />
        <Button busy={busy} onClick={() => input.current.click()}><FileUp className="h-4 w-4" aria-hidden="true" /> Choose CSV file</Button>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-slate-700">Or paste rows copied from Excel</summary>
        <textarea aria-label="Rows copied from Excel" value={pasted} onChange={(e) => setPasted(e.target.value)} rows={6} placeholder="Copy the rows in Excel with their headings, then paste here" className={`${inputClass} mt-2 !h-auto py-2`} />
        <Button className="mt-2" size="sm" variant="secondary" disabled={!pasted.trim()} onClick={() => onText(pasted)}>Use these rows</Button>
      </details>
    </>
  );
};

const PastImports = ({ imports }) => (
  <Card title="Past imports" flush className="mt-6">
    {imports.length === 0 ? <EmptyState title="Nothing imported yet" /> : (
      <Table>
        <thead><tr><Th>Date</Th><Th>What</Th><Th>File</Th><Th align="right">Added</Th><Th align="right">Updated</Th><Th align="right">Skipped</Th><Th align="right">Left out</Th></tr></thead>
        <tbody>
          {imports.map((row) => (
            <tr key={row._id}>
              <Td className="whitespace-nowrap text-slate-600">{formatDateTime(row.createdAt)}</Td>
              <Td className="font-medium">{IMPORT_TYPES[row.type].title}</Td>
              <Td className="max-w-[260px] truncate text-slate-600">{row.fileName || '-'}</Td>
              <Td align="right">{row.added}</Td>
              <Td align="right">{row.updated}</Td>
              <Td align="right">{row.skipped}</Td>
              <Td align="right">{row.failed}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    )}
  </Card>
);

const ImportPage = () => {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const type = IMPORT_TYPES[params.get('type')] ? params.get('type') : 'stock';
  const config = IMPORT_TYPES[type];

  const [locations, setLocations] = useState([]);
  const [imports, setImports] = useState(null);
  const [file, setFile] = useState(null); // { name, table, headerRow, headers }
  const [mapping, setMapping] = useState({});
  const [options, setOptions] = useState(DEFAULT_OPTIONS);
  const [preview, setPreview] = useState(null);
  const [show, setShow] = useState('all');
  const [skipErrors, setSkipErrors] = useState(false);
  const [allowRepeat, setAllowRepeat] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);

  const loadPast = useCallback(async () => {
    try {
      const [past, places] = await Promise.all([fetchImports(), fetchLocations()]);
      setImports(past);
      setLocations(places);
    } catch (err) {
      setImports([]);
      setError(apiError(err, 'Could not reach StockApp. Check that the API is running.'));
    }
  }, []);
  useEffect(() => { loadPast(); }, [loadPast]);

  // Any change to the file or settings makes the old check out of date.
  const clearCheck = () => { setPreview(null); setSkipErrors(false); setAllowRepeat(false); setShow('all'); setError(''); };

  const openTable = (name, table, forType) => {
    clearCheck();
    setDone(null);
    const filled = table.filter((row) => row.some(Boolean));
    if (filled.length < 2) {
      setFile(null);
      setError('This file needs a row of headings and at least one row of data.');
      return;
    }
    const headerRow = findHeaderRow(forType, table);
    const headers = table[headerRow];
    setFile({ name, table, headerRow, headers });
    setMapping(loadMapping(forType, headers));
  };

  const readFile = async (chosen) => {
    setError('');
    if (/\.(xlsx?|ods|numbers)$/i.test(chosen.name)) {
      setError(`${chosen.name} is a spreadsheet, not a CSV. In Excel choose File, Save As, then "CSV UTF-8", and add that file. You can also copy the rows and paste them below.`);
      return;
    }
    if (chosen.size > MAX_BYTES) { setError('This file is over 8 MB. Split it into smaller files.'); return; }
    setBusy('reading');
    try {
      openTable(chosen.name, parseCsv(decodeText(await chosen.arrayBuffer())), type);
    } catch {
      setError('Could not read this file. Save it again as CSV and try once more.');
    } finally {
      setBusy('');
    }
  };

  const chooseType = (next) => {
    setParams({ type: next }, { replace: true });
    if (file) openTable(file.name, file.table, next);
    setDone(null);
  };

  const setOption = (field, value) => { clearCheck(); setOptions({ ...options, [field]: value }); };
  const setColumn = (key, value) => {
    clearCheck();
    const next = { ...mapping };
    if (value === '') delete next[key];
    else {
      const column = Number(value);
      // One column can only fill one field, so take it away from the other one.
      Object.keys(next).forEach((other) => { if (next[other] === column) delete next[other]; });
      next[key] = column;
    }
    setMapping(next);
  };

  const rows = useMemo(() => (file ? buildRows(file.table, file.headerRow, mapping) : []), [file, mapping]);
  const missing = file ? missingFields(type, mapping) : [];
  const hasField = (key) => config.fields.some((field) => field.key === key);
  const hasDates = config.fields.some((field) => field.date && mapping[field.key] !== undefined);
  const request = { type, rows, options, fileName: file?.name };

  const check = async () => {
    setError('');
    setBusy('checking');
    try {
      const result = await previewImport(request);
      setPreview(result);
      setShow(result.summary.failed ? 'error' : 'all');
      saveMapping(type, file.headers, mapping);
    } catch (err) {
      setError(apiError(err, 'Could not check this file.'));
    } finally {
      setBusy('');
    }
  };

  const save = async () => {
    setError('');
    setBusy('saving');
    try {
      const result = await runImport({ ...request, skipErrors, allowRepeat });
      setDone({ type, fileName: file.name, ...result.summary });
      setFile(null);
      clearCheck();
      toast('Import finished.');
      loadPast();
    } catch (err) {
      setError(apiError(err, 'Could not import this file. Nothing was saved.'));
    } finally {
      setBusy('');
    }
  };

  const byLine = useMemo(() => new Map((preview?.results || []).map((row) => [row.line, row])), [preview]);
  const downloadProblems = () => {
    const bad = preview.results.filter((row) => row.status === 'error');
    downloadCsv(datedName(`${type}-problems`), [[...file.headers, 'Problem'], ...bad.map((row) => [...file.headers.map((_, i) => file.table[row.line - 1][i] ?? ''), row.message])]);
  };

  const shown = (preview?.results || []).filter((row) => show === 'all' || (show === 'error' ? row.status === 'error' : row.status !== 'error'));
  const previewFields = config.fields.filter((field) => mapping[field.key] !== undefined).slice(0, 6);
  const rowOf = useMemo(() => new Map(rows.map((row) => [row.line, row])), [rows]);
  const ready = preview ? preview.summary.added + preview.summary.updated : 0;
  const blocker = !preview ? ''
    : ready === 0 ? 'There is nothing new to import from this file.'
    : preview.importedBefore && !allowRepeat ? 'This file was imported before. Tick the box above to import it again.'
    : preview.summary.failed > 0 && !skipErrors ? 'Fix the rows with problems, or tick the box to leave them out.'
    : '';

  return (
    <>
      <PageHeader title="Import CSV" subtitle="Bring in lists from Excel or another system. Nothing is saved until you check it and press import." />

      {done && (
        <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 px-5 py-4 text-sm text-emerald-900">
          <span className="flex items-start gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> <span><strong>{IMPORT_TYPES[done.type].title} imported from {done.fileName}.</strong> {done.added} added, {done.updated} updated, {done.skipped} skipped{done.failed ? `, ${done.failed} left out` : ''}.</span></span>
          <Link to={IMPORT_TYPES[done.type].open.to} className={buttonClass('secondary', 'sm')}>{IMPORT_TYPES[done.type].open.label}</Link>
        </div>
      )}

      <Card title="1. Choose the data and the file">
        <div className="grid gap-6 lg:grid-cols-2">
          <fieldset className="grid content-start gap-2">
            <legend className="mb-2 text-sm font-medium text-slate-700">What is in the file?</legend>
            {Object.entries(IMPORT_TYPES).map(([key, { title, detail }]) => <Choice key={key} name="type" checked={type === key} onChange={() => chooseType(key)} title={title} detail={detail} />)}
          </fieldset>
          <div>
            <FileDrop onFile={readFile} onText={(text) => openTable('Pasted rows', parseCsv(text), type)} busy={busy === 'reading'} />
            <button type="button" className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-brand-700 hover:underline" onClick={() => downloadCsv(`${type}-example.csv`, templateTable(type))}>
              <Download className="h-4 w-4" aria-hidden="true" /> Download an example file for {config.title.toLowerCase()}
            </button>
          </div>
        </div>
        {error && !file && <Alert className="mt-4">{error}</Alert>}
      </Card>

      {file && (
        <Card title="2. Match the columns" className="mt-6" action={<span className="truncate text-sm text-slate-600">{file.name}, {plural(rows.length, 'row')}</span>} flush>
          <div className="grid gap-x-8 px-5 py-4 lg:grid-cols-2">
            {config.fields.map((field) => {
              const column = mapping[field.key];
              const example = column === undefined ? '' : rows.find((row) => row[field.key])?.[field.key];
              return (
                <div key={field.key} className="grid grid-cols-[8.5rem_1fr] items-center gap-3 border-b border-slate-100 py-2">
                  <label htmlFor={`column-${field.key}`} className="text-sm font-medium text-slate-800">{field.label}{field.required && <span className="font-normal text-slate-500"> (needed)</span>}</label>
                  <div className="flex min-w-0 items-center gap-3">
                    <Select id={`column-${field.key}`} className="!h-9 !w-1/2 shrink-0" value={column ?? ''} onChange={(e) => setColumn(field.key, e.target.value)}>
                      <option value="">Not in this file</option>
                      {file.headers.map((heading, index) => <option key={index} value={index}>{heading || `Column ${index + 1}`}</option>)}
                    </Select>
                    <span className="truncate text-sm text-slate-500">{example}</span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid gap-4 border-t border-slate-200 px-5 py-4">
            {type === 'stock' && (
              <fieldset>
                <legend className="mb-2 text-sm font-medium text-slate-700">What should the numbers do?</legend>
                <div className="grid gap-2 md:grid-cols-3">
                  <Choice name="stockMode" checked={options.stockMode === 'set'} onChange={() => setOption('stockMode', 'set')} title="Replace the count" detail="The file is a stock count" />
                  <Choice name="stockMode" checked={options.stockMode === 'add'} onChange={() => setOption('stockMode', 'add')} title="Add on top" detail="The file is extra stock" />
                  <Choice name="stockMode" checked={options.stockMode === 'details'} onChange={() => setOption('stockMode', 'details')} title="Only change prices" detail="Leave every count as it is" />
                </div>
              </fieldset>
            )}
            {type === 'sales' && (
              <fieldset>
                <legend className="mb-2 text-sm font-medium text-slate-700">Has this stock already left your count?</legend>
                <div className="grid gap-2 md:grid-cols-2">
                  <Choice name="takeStock" checked={options.takeStock} onChange={() => setOption('takeStock', true)} title="No, take it out now" detail="New sales, like today's lorry bills" />
                  <Choice name="takeStock" checked={!options.takeStock} onChange={() => setOption('takeStock', false)} title="Yes, leave stock alone" detail="Old sales, kept for history and forecasts" />
                </div>
              </fieldset>
            )}
            <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {hasField('location') && (
                <Field label="If a row has no location, use">
                  <Select value={options.location} onChange={(e) => setOption('location', e.target.value)}>
                    <option value="">Ask me to fix it</option>
                    {locations.map((location) => <option key={location} value={location}>{locationName(location)}</option>)}
                  </Select>
                </Field>
              )}
              {hasDates && (
                <Field label="Dates are written as">
                  <Select value={options.dateOrder} onChange={(e) => setOption('dateOrder', e.target.value)}>
                    <option value="dmy">Day first (31/12/2026)</option>
                    <option value="mdy">Month first (12/31/2026)</option>
                  </Select>
                </Field>
              )}
            </div>
            {['sales', 'openbills'].includes(type) && <Tick checked={options.createCustomers} onChange={(value) => setOption('createCustomers', value)}>Add customers that are not in StockApp yet</Tick>}
            <div className="flex flex-wrap items-center gap-3">
              <Button busy={busy === 'checking'} disabled={missing.length > 0} onClick={check}>Check {plural(rows.length, 'row')}</Button>
              {missing.length > 0 && <p className="text-sm text-slate-600">Still to match: {missing.join(', ')}.</p>}
            </div>
            {error && !preview && <Alert>{error}</Alert>}
          </div>
        </Card>
      )}

      {preview && (
        <Card title="3. Check and import" className="mt-6" flush>
          <StatStrip className="!rounded-none !border-x-0 !border-t-0">
            <Stat label="New rows" value={preview.summary.added} tone={preview.summary.added ? 'good' : 'default'} />
            <Stat label="Updated rows" value={preview.summary.updated} />
            <Stat label="Skipped" value={preview.summary.skipped} note="Already there or no change" />
            <Stat label="Problems" value={preview.summary.failed} tone={preview.summary.failed ? 'danger' : 'default'} />
          </StatStrip>
          {preview.facts.length > 0 && (
            <dl className="flex flex-wrap gap-x-8 gap-y-1 border-b border-slate-200 px-5 py-3 text-sm">
              {preview.facts.map(({ label, value, money: isMoney, signed }) => <div key={label} className="flex gap-2"><dt className="text-slate-600">{label}</dt><dd className="tabular font-semibold">{isMoney ? money(value) : `${signed && value > 0 ? '+' : ''}${value.toLocaleString('en-LK')}`}</dd></div>)}
            </dl>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <Segments label="Rows to show" value={show} onChange={setShow} options={[['all', `All (${preview.summary.rows})`], ['error', `Problems (${preview.summary.failed})`], ['good', 'Without problems']]} />
            {preview.summary.failed > 0 && <Button size="sm" variant="secondary" onClick={downloadProblems}><Download className="h-4 w-4" aria-hidden="true" /> Download problem rows</Button>}
          </div>
          {shown.length === 0 ? <EmptyState title="No rows here" /> : (
            <Table>
              <thead><tr><Th>Row</Th><Th>Result</Th>{previewFields.map((field) => <Th key={field.key}>{field.label}</Th>)}<Th>Note</Th></tr></thead>
              <tbody>
                {shown.slice(0, ROWS_SHOWN).map(({ line }) => {
                  const { status, message } = byLine.get(line);
                  return (
                    <tr key={line}>
                      <Td className="tabular text-slate-500">{line}</Td>
                      <Td><Badge tone={STATUS[status][0]}>{STATUS[status][1]}</Badge></Td>
                      {previewFields.map((field) => <Td key={field.key} className="max-w-[220px] truncate">{rowOf.get(line)?.[field.key]}</Td>)}
                      <Td className={`min-w-[220px] ${status === 'error' ? 'text-red-700' : 'text-slate-600'}`}>{message}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
          {shown.length > ROWS_SHOWN && <p className="px-5 py-3 text-sm text-slate-600">Showing the first {ROWS_SHOWN} of {shown.length} rows. All of them were checked.</p>}
          <div className="grid gap-3 border-t border-slate-200 px-5 py-4">
            {preview.importedBefore && <Alert tone="warning"><Tick checked={allowRepeat} onChange={setAllowRepeat}>You already imported this same file on {formatDateTime(preview.importedBefore)}. Import it again anyway</Tick></Alert>}
            {preview.summary.failed > 0 && ready > 0 && <Tick checked={skipErrors} onChange={setSkipErrors}>Leave out the {plural(preview.summary.failed, 'row')} with problems and import the rest</Tick>}
            {error && <Alert>{error}</Alert>}
            <div className="flex flex-wrap items-center gap-3">
              <Button size="lg" busy={busy === 'saving'} disabled={Boolean(blocker)} onClick={save}>Import {plural(ready, 'row')}</Button>
              {blocker && <p className="text-sm text-slate-600">{blocker}</p>}
            </div>
          </div>
        </Card>
      )}

      {imports ? <PastImports imports={imports} /> : <PageLoading />}
    </>
  );
};

export default ImportPage;
