/* Configuración de Numo.
   Completá con los datos de tu proyecto de Supabase (Project Settings → API Keys).
   La "publishable key" es pública: está pensada para ir en la página.
   NUNCA pongas acá la "secret key" ni la "service_role". */
window.NUMO_CONFIG = {
  supabaseUrl: "https://jecxttcmpsggdihfusit.supabase.co", // ej: https://abcdefghijkl.supabase.co
  supabaseKey: "sb_publishable_Idd-hWNL_SKWY1fdi16cUg_S23pDlFP", // ej: sb_publishable_...
  // Verificación anti-robots al crear cuenta, entrar y recuperar la contraseña (Cloudflare Turnstile).
  // Es la "site key", pública. Activá Captcha en Supabase recién DESPUÉS de publicar esto.
  turnstileSiteKey: "0x4AAAAAAGt1lRhZ1sn3lrl1",
};
