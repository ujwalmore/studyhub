import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const isConfigured = Boolean(url && anon && !url.includes('YOUR-PROJECT'));
export const supabase = isConfigured ? createClient(url, anon) : null;
export const SUPABASE_URL = url || '';
export const SUPABASE_ANON_KEY = anon || '';
export const ADMIN_EMAIL = (import.meta.env.VITE_ADMIN_EMAIL || 'studyhubowner@gmail.com').toLowerCase();
