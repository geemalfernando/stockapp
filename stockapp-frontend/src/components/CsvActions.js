// src/components/CsvActions.js
import React from 'react';
import { Link } from 'react-router-dom';
import { Download, FileUp } from 'lucide-react';
import { Button, buttonClass } from './ui';
import { csvTable } from '../utils/importTypes';
import { datedName, downloadCsv } from '../utils/csv';

// The import and download buttons on a list page. rows() is only worked out when you press download.
const CsvActions = ({ type, name, rows, keys, disabled }) => (
  <>
    <Link to={`/import?type=${type}`} className={buttonClass('secondary')}><FileUp className="h-4 w-4" aria-hidden="true" /> Import CSV</Link>
    {rows && <Button variant="secondary" disabled={disabled} onClick={() => downloadCsv(datedName(name), csvTable(type, rows(), keys))}><Download className="h-4 w-4" aria-hidden="true" /> Download CSV</Button>}
  </>
);

export default CsvActions;
