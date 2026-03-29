import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('Missing Supabase configuration')
}

export const supabaseBucket = import.meta.env.VITE_SUPABASE_BUCKET ?? 'cliplite-bucket'

export const supabase = createClient(supabaseUrl, supabaseAnonKey)
