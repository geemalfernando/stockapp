// src/api/imports.js
import apiClient from '../api/ api';

export const fetchImports = async () => (await apiClient.get('/imports')).data.data;
export const previewImport = async (request) => (await apiClient.post('/imports/preview', request)).data.data;
export const runImport = async (request) => (await apiClient.post('/imports', request)).data.data;
