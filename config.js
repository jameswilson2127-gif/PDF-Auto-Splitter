/* ============================================================
   YOUR SETTINGS — fill these in (see SETUP-GUIDE.html)
   Everything here is safe to be public. Never put secret keys here.
   ============================================================ */
window.APP_CONFIG = {
  BRAND: 'Auto PDF Splitter',
  OWNER_NAME: 'Dr Abhishek Singh',          // shown on Terms / Contact pages
  CONTACT_EMAIL: 'jameswilson2127@gmail.com',
  CITY: 'Shahjahanpur, Uttar Pradesh, India',

  // Supabase → Project Settings → API
  SUPABASE_URL: 'https://xlkxzayajewacitrgpwe.supabase.co',                      // e.g. https://abcdxyz.supabase.co
  SUPABASE_ANON_KEY: 'sb_publishable_7sJqGmCD43tjUuPafojxig_ATmCrRpw',                 // the "anon public" key

  // Razorpay → Account & Settings → API Keys (the Key ID only, not the secret)
  RAZORPAY_KEY_ID: 'rzp_live_U1RSYSy5ygzwnX',                   // rzp_live_... or rzp_test_...

  // Shown on the page. The real prices/limits are set in schema.sql (app_settings).
  PRICES: { yearly: 149, lifetime: 499 },
  FREE: { books: 2, maxMB: 100 },
};
