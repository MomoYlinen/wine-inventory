// Public values only (the publishable key is meant to be public).
// Production: the "Wine inventory" Supabase project.
(function () {
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  window.WINE = local
    ? {
      supabaseUrl: "http://127.0.0.1:54321",
      publishableKey: "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH",
      functionUrl: "http://127.0.0.1:54321/functions/v1/wine-mcp",
    }
    : {
      supabaseUrl: "https://mavnjqkekhfvzpwdupmc.supabase.co",
      publishableKey: "sb_publishable__0SqPomJK29v6c5G_mwzRg_kWYcEIqS",
      functionUrl: "https://mavnjqkekhfvzpwdupmc.supabase.co/functions/v1/wine-mcp",
    };
})();
